import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const KNOWN_PAREN_KEYS = new Set([
    'number of videos',
    'no of videos',
    'no of video',
    'video count',
    'videos count',
    'total videos',
    'videos',
    'client name',
    'client',
    'client email',
    'rate per video',
    'per video rate',
    'per video charge',
    'price per video',
    'unit price',
    'rate',
    'subtotal',
    'sub total',
    'tax',
    'gst',
    'total amount',
    'grand total',
    'total due',
    'net amount',
    'total',
    'invoice number',
    'invoice no',
    'period',
    'billing period',
    'month',
    'date',
    'invoice date',
    'due date',
    'total number of videos',
    'video dates',
    'videos date',
    'video given dates',
    'given dates',
    'project dates',
    'video details',
    'videos list',
    'projects list',
    'notes'
]);

const normalizeKey = (raw) => String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const toWinAnsiSafe = (value) => String(value ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7E]/g, ' ')
    .trim();

const fmtInrSafe = (val) => {
    const num = Number(val || 0);
    return `Rs. ${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
};

const fmtDateSafe = (val) => new Date(val || Date.now()).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata'
});

const fmtMonthSafe = (ym) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym || ''))) return String(ym || '');
    const [y, m] = ym.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};

export const isKnownInvoiceKey = (inner) => {
    const key = normalizeKey(inner);
    if (!key) return false;
    if (/^(video|project|item|date|given date|video date|amount|price)\s+\d{1,2}$/.test(key)) {
        return true;
    }
    return [
        'total number of videos', 'number of videos', 'no of videos', 'no of video', 'video count', 'videos count', 'total videos', 'videos', 'qty', 'quantity',
        'client name', 'client', 'customer name', 'billed to', 'bill to',
        'client email', 'email',
        'rate per video', 'per video rate', 'per video charge', 'video rate', 'price per video', 'unit price', 'rate',
        'subtotal', 'sub total',
        'tax', 'gst', 'tax percent',
        'total amount', 'grand total', 'total due', 'net amount', 'total', 'amount',
        'invoice number', 'invoice no', 'invoice id', 'invoice #',
        'billing month', 'month',
        'billing period', 'period', 'date range',
        'invoice date', 'billing date', '25th date', 'date',
        'due date',
        'video dates', 'videos date', 'video given dates', 'given dates', 'project dates', 'submission dates',
        'video details', 'videos list', 'projects list', 'project details',
        'notes', 'note'
    ].includes(key);
};

export const resolvePlaceholderValue = (rawInner, draft, customValues = {}) => {
    const cleanRaw = String(rawInner || '').trim();
    const key = normalizeKey(cleanRaw);

    if (customValues && typeof customValues === 'object') {
        if (cleanRaw in customValues && String(customValues[cleanRaw]).trim() !== '') {
            return String(customValues[cleanRaw]).trim();
        }
        if (key in customValues && String(customValues[key]).trim() !== '') {
            return String(customValues[key]).trim();
        }
        for (const [k, v] of Object.entries(customValues)) {
            if (normalizeKey(k) === key && String(v ?? '').trim() !== '') {
                return String(v).trim();
            }
        }
    }

    if (['total number of videos', 'number of videos', 'no of videos', 'no of video', 'video count', 'videos count', 'total videos', 'videos', 'qty', 'quantity'].includes(key)) {
        return String(draft.videoCount ?? 0);
    }
    if (['client name', 'client', 'customer name', 'billed to', 'bill to'].includes(key)) {
        return draft.clientName || '';
    }
    if (['client email', 'email'].includes(key)) {
        return draft.clientEmail || '';
    }
    if (['rate per video', 'per video rate', 'per video charge', 'video rate', 'price per video', 'unit price', 'rate'].includes(key)) {
        return Number(draft.ratePerVideo || 0) > 0 ? fmtInrSafe(draft.ratePerVideo) : 'Per project';
    }
    if (['subtotal', 'sub total'].includes(key)) {
        return fmtInrSafe(draft.subtotal || 0);
    }
    if (['tax', 'gst', 'tax percent'].includes(key)) {
        return `${Number(draft.taxPercent || 0)}%`;
    }
    if (['total amount', 'grand total', 'total due', 'net amount', 'total', 'amount'].includes(key)) {
        return fmtInrSafe(draft.totalAmount || 0);
    }
    if (['invoice number', 'invoice no', 'invoice id', 'invoice'].includes(key)) {
        return draft.invoiceNumber || 'PREVIEW';
    }
    if (['billing month', 'month'].includes(key)) {
        return fmtMonthSafe(draft.monthKey);
    }
    if (['billing period', 'period', 'date range'].includes(key)) {
        return `${fmtDateSafe(draft.periodStart)} - ${fmtDateSafe(draft.periodEnd)}`;
    }
    if (['invoice date', 'billing date', '25th date', 'date'].includes(key)) {
        return fmtDateSafe(draft.periodEnd || new Date());
    }
    if (key === 'due date') {
        const base = new Date(draft.periodEnd || Date.now());
        return fmtDateSafe(new Date(base.getTime() + 5 * 24 * 60 * 60 * 1000));
    }
    if (['video dates', 'videos date', 'video given dates', 'given dates', 'project dates', 'submission dates'].includes(key)) {
        const items = draft.items || [];
        if (!items.length) return fmtDateSafe(draft.periodStart || new Date());
        return items.map((it) => fmtDateSafe(it.givenAt || it.deliveredAt || draft.periodStart)).join(', ');
    }
    if (['video details', 'videos list', 'projects list', 'project details'].includes(key)) {
        const items = draft.items || [];
        if (!items.length) return `Monthly editing (${draft.videoCount ?? 0} videos) - ${fmtInrSafe(draft.totalAmount || 0)}`;
        return items.map((it, idx) => `${idx + 1}. ${it.name || 'Video'} (${fmtDateSafe(it.givenAt || it.deliveredAt || draft.periodStart)}) - ${fmtInrSafe(it.amount || 0)}`).join('\n');
    }
    const rowMatch = key.match(/^(video|project|item|date|given date|video date|amount|price)\s+(\d{1,2})$/);
    if (rowMatch) {
        const fieldType = rowMatch[1];
        const rowIndex = Number(rowMatch[2]) - 1;
        const item = (draft.items || [])[rowIndex];
        if (!item) return '';
        if (fieldType === 'date' || fieldType === 'given date' || fieldType === 'video date') {
            return fmtDateSafe(item.givenAt || item.deliveredAt || draft.periodStart);
        }
        if (fieldType === 'amount' || fieldType === 'price') {
            return fmtInrSafe(item.amount || 0);
        }
        return item.name || '';
    }
    if (['notes', 'note'].includes(key)) {
        return draft.notes || '';
    }
    return null;
};

export async function extractPdfPlaceholders(pdfBuffer) {
    const data = new Uint8Array(pdfBuffer);
    const loadingTask = getDocument({ data, verbosity: 0 });
    const doc = await loadingTask.promise;
    const tokens = [];
    const seenPlaceholders = [];
    const seenSet = new Set();

    try {
        for (let pIdx = 0; pIdx < doc.numPages; pIdx += 1) {
            const page = await doc.getPage(pIdx + 1);
            const textContent = await page.getTextContent();
            const items = (textContent.items || [])
                .filter((it) => it && typeof it.str === 'string' && it.str.length > 0 && Array.isArray(it.transform))
                .map((it) => {
                    const fontSize = Math.max(7, Math.abs(it.transform[3] || it.height || 11));
                    return {
                        str: it.str,
                        x: Number(it.transform[4] || 0),
                        y: Number(it.transform[5] || 0),
                        width: Math.max(1, Number(it.width || it.str.length * fontSize * 0.5)),
                        height: Math.max(fontSize, Number(it.height || fontSize)),
                        fontSize
                    };
                });

            // Group runs into horizontal lines (within 3pt Y)
            items.sort((a, b) => b.y - a.y || a.x - b.x);
            const lines = [];
            for (const it of items) {
                const lastLine = lines[lines.length - 1];
                if (lastLine && Math.abs(lastLine.y - it.y) <= 3.5) {
                    lastLine.runs.push(it);
                } else {
                    lines.push({ y: it.y, runs: [it] });
                }
            }

            for (const line of lines) {
                line.runs.sort((a, b) => a.x - b.x);
                // Build merged string with character coordinate mapping
                let fullStr = '';
                const charCoords = [];
                let prevEndX = null;

                for (const run of line.runs) {
                    if (prevEndX !== null && run.x - prevEndX > run.fontSize * 0.25 && !fullStr.endsWith(' ') && !run.str.startsWith(' ')) {
                        fullStr += ' ';
                        charCoords.push({ x: prevEndX, endX: run.x, y: run.y, fontSize: run.fontSize, height: run.height });
                    }
                    const chars = [...run.str];
                    const charW = run.width / Math.max(1, chars.length);
                    chars.forEach((ch, ci) => {
                        fullStr += ch;
                        charCoords.push({
                            x: run.x + ci * charW,
                            endX: run.x + (ci + 1) * charW,
                            y: run.y,
                            fontSize: run.fontSize,
                            height: run.height
                        });
                    });
                    prevEndX = Math.max(prevEndX ?? 0, run.x + run.width);
                }

                // Scan for {{...}}, [...], {...}, or known (...)
                const regex = /\{\{([^{}]{1,80})\}\}|\[([^\[\]]{1,80})\]|\{([^{}]{1,80})\}|\(([^()]{1,60})\)/g;
                let match;
                while ((match = regex.exec(fullStr)) !== null) {
                    const raw = match[0];
                    const inner = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? '').trim();
                    const isParen = Boolean(match[4]);
                    if (!inner) continue;
                    if (isParen && !KNOWN_PAREN_KEYS.has(normalizeKey(inner))) continue;

                    const startIdx = match.index;
                    const endIdx = Math.min(charCoords.length - 1, startIdx + raw.length - 1);
                    const startC = charCoords[startIdx];
                    const endC = charCoords[endIdx];
                    if (!startC || !endC) continue;

                    const boxWidth = Math.max(8, endC.endX - startC.x);
                    tokens.push({
                        raw,
                        inner,
                        key: normalizeKey(inner),
                        pageIndex: pIdx,
                        x: startC.x,
                        y: startC.y,
                        width: boxWidth,
                        height: startC.height,
                        fontSize: startC.fontSize,
                        isBoldHint: /total|amount|video|invoice|client/i.test(inner)
                    });

                    if (!seenSet.has(raw)) {
                        seenSet.add(raw);
                        seenPlaceholders.push(raw);
                    }
                }
            }
        }
        return {
            pageCount: doc.numPages,
            tokens,
            detectedPlaceholders: seenPlaceholders
        };
    } finally {
        await loadingTask.destroy().catch(() => undefined);
    }
}

export async function fillSamplePdfTemplate(samplePdfBuffer, draft, customValues = {}) {
    const [{ tokens }, pdfDoc] = await Promise.all([
        extractPdfPlaceholders(samplePdfBuffer),
        PDFDocument.load(samplePdfBuffer)
    ]);

    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const pages = pdfDoc.getPages();

    for (const token of tokens) {
        const resolved = resolvePlaceholderValue(token.inner, draft, customValues);
        if (resolved === null) continue;
        const page = pages[token.pageIndex];
        if (!page) continue;

        const rawLines = String(resolved).split(/\r?\n/).map((line) => toWinAnsiSafe(line));
        const font = token.isBoldHint ? fontBold : fontRegular;
        let fontSize = Math.max(8, Math.min(22, token.fontSize || 11));
        const longestLine = rawLines.reduce((a, b) => (a.length >= b.length ? a : b), '');
        let textWidth = font.widthOfTextAtSize(longestLine || ' ', fontSize);
        if (rawLines.length === 1 && textWidth > token.width * 1.35 && longestLine.length > 0) {
            fontSize = Math.max(7.5, fontSize * ((token.width * 1.35) / textWidth));
            textWidth = font.widthOfTextAtSize(longestLine, fontSize);
        }

        const lineStep = fontSize * 1.32;
        const coverWidth = Math.max(token.width + 4, textWidth + 6);
        const totalBlockHeight = rawLines.length > 1
            ? Math.max(token.height, fontSize) + (rawLines.length - 1) * lineStep + fontSize * 0.45
            : Math.max(token.height, fontSize) * 1.28;
        const coverY = rawLines.length > 1
            ? Math.max(0, token.y - (rawLines.length - 1) * lineStep - fontSize * 0.25)
            : Math.max(0, token.y - fontSize * 0.25);

        page.drawRectangle({
            x: Math.max(0, token.x - 1.5),
            y: coverY,
            width: coverWidth,
            height: totalBlockHeight,
            color: rgb(1, 1, 1)
        });

        rawLines.forEach((lineText, idx) => {
            if (!lineText) return;
            page.drawText(lineText, {
                x: token.x,
                y: token.y - idx * lineStep,
                size: fontSize,
                font,
                color: rgb(0.09, 0.1, 0.08)
            });
        });
    }

    const bytes = await pdfDoc.save();
    return Buffer.from(bytes);
}

const fmtAmountFixed = (val) => {
    const num = Number(val || 0);
    return `Rs. ${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const padDateSafe = (val) => {
    const d = new Date(val || Date.now());
    const day = String(d.toLocaleDateString('en-IN', { day: '2-digit', timeZone: 'Asia/Kolkata' })).padStart(2, '0');
    const mon = d.toLocaleDateString('en-IN', { month: 'short', timeZone: 'Asia/Kolkata' });
    const yr = d.toLocaleDateString('en-IN', { year: 'numeric', timeZone: 'Asia/Kolkata' });
    return `${day} ${mon} ${yr}`;
};

export async function buildBefhueInvoicePdf(draft, customValues = {}) {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const navy = rgb(0.118, 0.208, 0.341);      // #1E3557
    const ink = rgb(0.09, 0.11, 0.15);
    const muted = rgb(0.35, 0.39, 0.45);
    const lightBg = rgb(0.96, 0.97, 0.985);
    const borderCol = rgb(0.86, 0.89, 0.93);
    const white = rgb(1, 1, 1);

    const pageW = 595.28;
    const pageH = 841.89;
    const margin = 50;
    const contentW = pageW - margin * 2;

    let page = pdfDoc.addPage([pageW, pageH]);
    let y = pageH - 54;

    const drawRight = (text, rightX, posY, size, font, color) => {
        const s = toWinAnsiSafe(text);
        if (!s) return;
        const w = font.widthOfTextAtSize(s, size);
        page.drawText(s, { x: rightX - w, y: posY, size, font, color });
    };

    const drawHeader = () => {
        page.drawText('Befhue', { x: margin, y, size: 22, font: fontBold, color: navy });
        drawRight('INVOICE', pageW - margin, y, 24, fontBold, navy);
        y -= 17;
        page.drawText('Video Editing & Content Creation', { x: margin, y, size: 9.5, font: fontRegular, color: muted });
        y -= 13;
        page.drawText('Coimbatore, Tamil Nadu', { x: margin, y, size: 9.5, font: fontRegular, color: muted });
        y -= 13;
        page.drawText('hello@befhue.com', { x: margin, y, size: 9.5, font: fontRegular, color: muted });
        y -= 14;
        page.drawLine({ start: { x: margin, y }, end: { x: pageW - margin, y }, thickness: 1, color: borderCol });
        y -= 24;
    };

    drawHeader();

    // BILL TO (left) + Invoice Metadata (right)
    const metaStartY = y;
    const invDateObj = new Date(draft.periodEnd || Date.now());
    const dueDateObj = new Date(invDateObj.getTime() + 5 * 24 * 60 * 60 * 1000);

    page.drawText('BILL TO', { x: margin, y: metaStartY, size: 8.5, font: fontBold, color: muted });
    page.drawText(toWinAnsiSafe(draft.clientName || 'Client'), { x: margin, y: metaStartY - 17, size: 11, font: fontBold, color: ink });
    if (draft.clientPhone) {
        page.drawText(toWinAnsiSafe(`Phone: ${draft.clientPhone}`), { x: margin, y: metaStartY - 33, size: 9.5, font: fontRegular, color: muted });
        page.drawText(toWinAnsiSafe(draft.clientEmail || ''), { x: margin, y: metaStartY - 47, size: 9.5, font: fontRegular, color: muted });
    } else {
        page.drawText(toWinAnsiSafe(draft.clientEmail || ''), { x: margin, y: metaStartY - 33, size: 9.5, font: fontRegular, color: muted });
    }

    const metaRows = [
        ['Invoice No.', draft.invoiceNumber || 'PREVIEW'],
        ['Invoice Date', padDateSafe(invDateObj)],
        ['Billing Period', fmtMonthSafe(draft.monthKey)],
        ['Due Date', padDateSafe(dueDateObj)]
    ];
    metaRows.forEach(([label, val], idx) => {
        const rowY = metaStartY - idx * 16;
        page.drawText(label, { x: pageW - margin - 205, y: rowY, size: 9.5, font: fontRegular, color: muted });
        drawRight(val, pageW - margin, rowY, 9.5, idx === 0 ? fontBold : fontRegular, ink);
    });

    y = metaStartY - 78;

    // Table columns matching sample invoice: #, Description, Given Date, Rate, Amount
    const colX = {
        num: margin + 8,
        desc: margin + 32,
        date: margin + 275,
        rate: pageW - margin - 92,
        amt: pageW - margin - 8
    };

    const drawTableHeader = (posY) => {
        page.drawRectangle({ x: margin, y: posY - 7, width: contentW, height: 24, color: navy });
        page.drawText('#', { x: colX.num, y: posY, size: 9, font: fontBold, color: white });
        page.drawText('Description', { x: colX.desc, y: posY, size: 9, font: fontBold, color: white });
        page.drawText('Given Date', { x: colX.date, y: posY, size: 9, font: fontBold, color: white });
        drawRight('Rate', colX.rate, posY, 9, fontBold, white);
        drawRight('Amount', colX.amt, posY, 9, fontBold, white);
        return posY - 26;
    };

    y = drawTableHeader(y);

    const items = (draft.items && draft.items.length > 0)
        ? draft.items
        : [{
            name: `Monthly video editing package (${draft.videoCount ?? 0} video(s))`,
            givenAt: draft.periodStart,
            amount: draft.subtotal || 0
        }];

    items.forEach((it, idx) => {
        if (y < 150) {
            page = pdfDoc.addPage([pageW, pageH]);
            y = pageH - 54;
            y = drawTableHeader(y);
        }
        if (idx % 2 === 1) {
            page.drawRectangle({ x: margin, y: y - 7, width: contentW, height: 24, color: lightBg });
        }
        const desc = toWinAnsiSafe(it.name || 'Video project').slice(0, 40);
        const dateStr = padDateSafe(it.givenAt || it.deliveredAt || draft.periodStart);
        const itemRate = Number(draft.ratePerVideo || 0) > 0 ? Number(draft.ratePerVideo) : Number(it.amount || 0);
        const itemAmt = Number(draft.ratePerVideo || 0) > 0 ? Number(draft.ratePerVideo) : Number(it.amount || 0);

        page.drawText(String(idx + 1), { x: colX.num, y, size: 9.5, font: fontRegular, color: ink });
        page.drawText(desc, { x: colX.desc, y, size: 9.5, font: fontRegular, color: ink });
        page.drawText(dateStr, { x: colX.date, y, size: 9.5, font: fontRegular, color: muted });
        drawRight(fmtAmountFixed(itemRate), colX.rate, y, 9.5, fontRegular, ink);
        drawRight(fmtAmountFixed(itemAmt), colX.amt, y, 9.5, fontRegular, ink);

        page.drawLine({ start: { x: margin, y: y - 7 }, end: { x: pageW - margin, y: y - 7 }, thickness: 0.5, color: borderCol });
        y -= 24;
    });

    y -= 14;
    if (y < 210) {
        page = pdfDoc.addPage([pageW, pageH]);
        y = pageH - 70;
    }

    // Totals Summary (right-aligned)
    const sumLabelX = pageW - margin - 210;
    const taxPercent = Number(draft.taxPercent || 0);
    const subtotalVal = Number(draft.subtotal || 0);
    const taxVal = Math.max(0, Number(draft.totalAmount || 0) - subtotalVal);
    const rateLabel = Number(draft.ratePerVideo || 0) > 0
        ? fmtAmountFixed(draft.ratePerVideo)
        : (items.length === 1 ? fmtAmountFixed(items[0].amount || 0) : 'Per project');

    const summaryRows = [
        ['Total videos', String(draft.videoCount ?? items.length)],
        ['Rate per video', rateLabel],
        ['Subtotal', fmtAmountFixed(subtotalVal)],
        [`GST (${taxPercent}%)`, fmtAmountFixed(taxVal)]
    ];
    summaryRows.forEach(([label, val]) => {
        page.drawText(label, { x: sumLabelX, y, size: 9.5, font: fontRegular, color: muted });
        drawRight(val, pageW - margin - 8, y, 9.5, fontRegular, ink);
        y -= 18;
    });

    y -= 8;
    page.drawRectangle({ x: sumLabelX - 8, y: y - 7, width: (pageW - margin) - (sumLabelX - 8), height: 25, color: navy });
    page.drawText('TOTAL DUE', { x: sumLabelX, y, size: 10.5, font: fontBold, color: white });
    drawRight(fmtAmountFixed(draft.totalAmount || 0), pageW - margin - 8, y, 10.5, fontBold, white);

    y -= 44;

    // Payment Details & Notes
    page.drawText('Payment Details', { x: margin, y, size: 10, font: fontBold, color: ink });
    y -= 15;
    const bankLine = customValues['Payment Bank'] || 'Bank: Sample Bank | A/C Name: Befhue';
    const upiLine = customValues['UPI'] || 'UPI: befhue@upi';
    page.drawText(toWinAnsiSafe(bankLine), { x: margin, y, size: 9.2, font: fontRegular, color: muted });
    y -= 14;
    page.drawText(toWinAnsiSafe(upiLine), { x: margin, y, size: 9.2, font: fontRegular, color: muted });

    y -= 24;
    page.drawText('Notes', { x: margin, y, size: 10, font: fontBold, color: ink });
    y -= 15;
    const noteText = toWinAnsiSafe(draft.notes || 'Payment is due within 5 days of the invoice date. Thank you for your business!');
    page.drawText(noteText.slice(0, 95), { x: margin, y, size: 9.2, font: fontRegular, color: muted });

    page.drawText('This is a computer-generated invoice and does not require a signature.', {
        x: margin,
        y: 55,
        size: 8.5,
        font: fontRegular,
        color: muted
    });

    const bytes = await pdfDoc.save();
    return Buffer.from(bytes);
}
