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
    return [
        'number of videos', 'no of videos', 'no of video', 'video count', 'videos count', 'total videos', 'videos', 'qty', 'quantity',
        'client name', 'client', 'customer name', 'billed to', 'bill to',
        'client email', 'email',
        'rate per video', 'per video rate', 'per video charge', 'video rate', 'price per video', 'unit price', 'rate',
        'subtotal', 'sub total',
        'tax', 'gst', 'tax percent',
        'total amount', 'grand total', 'total due', 'net amount', 'total', 'amount',
        'invoice number', 'invoice no', 'invoice id', 'invoice #',
        'billing month', 'month',
        'billing period', 'period', 'date range',
        'invoice date', 'billing date', 'date',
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

    if (['number of videos', 'no of videos', 'no of video', 'video count', 'videos count', 'total videos', 'videos', 'qty', 'quantity'].includes(key)) {
        return String(draft.videoCount ?? 0);
    }
    if (['client name', 'client', 'customer name', 'billed to', 'bill to'].includes(key)) {
        return draft.clientName || '';
    }
    if (['client email', 'email'].includes(key)) {
        return draft.clientEmail || '';
    }
    if (['rate per video', 'per video rate', 'per video charge', 'video rate', 'price per video', 'unit price', 'rate'].includes(key)) {
        return fmtInrSafe(draft.ratePerVideo || 0);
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
    if (['invoice date', 'billing date', 'date'].includes(key)) {
        return fmtDateSafe(draft.periodEnd || new Date());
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

        const safeText = toWinAnsiSafe(resolved);
        const font = token.isBoldHint ? fontBold : fontRegular;
        let fontSize = Math.max(8, Math.min(22, token.fontSize || 11));
        let textWidth = font.widthOfTextAtSize(safeText || ' ', fontSize);
        if (textWidth > token.width * 1.35 && safeText.length > 0) {
            fontSize = Math.max(7.5, fontSize * ((token.width * 1.35) / textWidth));
            textWidth = font.widthOfTextAtSize(safeText, fontSize);
        }

        const coverWidth = Math.max(token.width + 4, textWidth + 6);
        const coverHeight = Math.max(token.height, fontSize) * 1.28;
        page.drawRectangle({
            x: Math.max(0, token.x - 1.5),
            y: Math.max(0, token.y - fontSize * 0.25),
            width: coverWidth,
            height: coverHeight,
            color: rgb(1, 1, 1)
        });

        if (safeText) {
            page.drawText(safeText, {
                x: token.x,
                y: token.y,
                size: fontSize,
                font,
                color: rgb(0.09, 0.1, 0.08)
            });
        }
    }

    const bytes = await pdfDoc.save();
    return Buffer.from(bytes);
}
