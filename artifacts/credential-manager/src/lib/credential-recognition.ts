export type CredentialPdfRecognition = {
  title: string | null;
  issueDate: string | null;
  ocrUnavailable: boolean;
};

const dateSource = String.raw`\b(?:(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.](?:19|20)\d{2}|\d{1,2}\s+[A-Za-z]+\s+(?:19|20)\d{2}|[A-Za-z]+\s+\d{1,2},?\s+(?:19|20)\d{2})\b`;
const issueDateLabel = /\b(?:issue date|date issued|issued on|issued date|issued\s*:|date of issue|date of issuance|received on|date received|received date|earned on|date earned|effective date|awarded on|date awarded|date of award|completed on|date completed|date of completion|certified on|date certified|granted on|date granted|obtained on|date obtained|date of training)\b/i;
const nonIssueDateLabel = /\b(?:expires?|expiration|expiry|renew(?:al| by)?|valid\s+(?:through|until|to)|good\s+through|date of birth|birth date|born)\b/i;
const titleTerms = /\b(?:certificate|certification|certified|credential|diploma|licen[cs]e|qualification|training|course|program(?:me)?|first aid|cpr|aed|acls|bls|pals|osha|food\s+(?:safety|handler|handling)|manual handling|lifeguard|safeguard(?:ing)?|fire safety|forklift|emergency response|child protection|abuse reporting)\b/i;
const distinctTitleTerms = /\b(?:certificate|certification|certified|credential|diploma|licen[cs]e|qualification|first aid|cpr|aed|acls|bls|pals|osha|food\s+(?:safety|handler|handling)|manual handling|lifeguard|safeguard(?:ing)?|fire safety|forklift|emergency response|child protection|abuse reporting)\b/i;
const issuerTerms = /\b(?:provider|institute|university|school|academy|college|association|department|center|centre)\b/i;
const titleLabel = /^(?:(?:credential|qualification|course|program|programme|certificate|certification|licen[cs]e)\s+)?title\s*[:：-]\s*(.+)$/i;
const valueLabel = /^(?:credential|qualification|course|program|programme|certificate|certification|licen[cs]e)\s*[:：-]\s*(.+)$/i;
const titleBoilerplate = /\b(?:this is to certify|this certifies|presented to|awarded to|issued to|has successfully completed|successfully completed|certificate\s+(?:no\.?|number|id)|credential\s+(?:no\.?|number|id)|date of birth|birth date)\b/i;

export function normalizeCandidateDate(raw: string): string | null {
  let year = '';
  let month = '';
  let day = '';
  const numeric = raw.match(/\b((?:19|20)\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b|\b(\d{1,2})[-/.](\d{1,2})[-/.]((?:19|20)\d{2})\b/);
  if (numeric) {
    if (numeric[1]) {
      [, year, month, day] = numeric;
    } else {
      const first = Number(numeric[4]);
      const second = Number(numeric[5]);
      year = numeric[6];
      if (first > 12) {
        day = numeric[4];
        month = numeric[5];
      } else if (second > 12) {
        month = numeric[4];
        day = numeric[5];
      } else {
        // Ambiguous numeric dates use the app's U.S. month/day convention.
        month = numeric[4];
        day = numeric[5];
      }
    }
  } else {
    const months: Record<string, string> = {
      jan: '01', january: '01', feb: '02', february: '02', mar: '03', march: '03',
      apr: '04', april: '04', may: '05', jun: '06', june: '06', jul: '07',
      july: '07', aug: '08', august: '08', sep: '09', sept: '09', september: '09',
      oct: '10', october: '10', nov: '11', november: '11', dec: '12', december: '12',
    };
    const named = raw.match(/\b(\d{1,2})\s+([A-Za-z]+),?\s+((?:19|20)\d{2})\b|\b([A-Za-z]+)\s+(\d{1,2}),?\s+((?:19|20)\d{2})\b/i);
    if (!named) return null;
    if (named[1]) {
      day = named[1];
      month = months[named[2].toLowerCase()];
      year = named[3];
    } else {
      month = months[named[4].toLowerCase()];
      day = named[5];
      year = named[6];
    }
  }
  if (!year || !month || !day) return null;
  const normalized = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const parsed = new Date(`${normalized}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === normalized ? normalized : null;
}

function nearestLabel(text: string, candidateStart: number, candidateEnd: number, label: RegExp): { distance: number; before: boolean } | null {
  const searchStart = Math.max(0, candidateStart - 150);
  const searchEnd = Math.min(text.length, candidateEnd + 150);
  const expression = new RegExp(label.source, `${label.flags.replace('g', '')}g`);
  let nearest: { distance: number; before: boolean } | null = null;
  for (const match of text.slice(searchStart, searchEnd).matchAll(expression)) {
    const start = searchStart + (match.index ?? 0);
    const end = start + match[0].length;
    const before = end <= candidateStart;
    const distance = before ? candidateStart - end : start >= candidateEnd ? start - candidateEnd : 0;
    if (!nearest || distance < nearest.distance) nearest = { distance, before };
  }
  return nearest;
}

function nearestLabelDistance(text: string, candidateStart: number, candidateEnd: number, label: RegExp): number {
  return nearestLabel(text, candidateStart, candidateEnd, label)?.distance ?? Number.POSITIVE_INFINITY;
}

export function findCandidateIssueDate(text: string): string | null {
  const candidates = [...text.matchAll(new RegExp(dateSource, 'gi'))]
    .map((match) => ({
      raw: match[0],
      index: match.index ?? 0,
      value: normalizeCandidateDate(match[0]),
    }))
    .filter((candidate): candidate is { raw: string; index: number; value: string } => candidate.value !== null);

  const contexts = candidates.map((candidate) => {
    const end = candidate.index + candidate.raw.length;
    const lineStart = text.lastIndexOf('\n', candidate.index) + 1;
    const lineEnd = text.indexOf('\n', end);
    const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
    const lineStartIndex = candidate.index - lineStart;
    const lineEndIndex = end - lineStart;
    const surroundingIssue = nearestLabel(text, candidate.index, end, issueDateLabel);
    const surroundingOther = nearestLabel(text, candidate.index, end, nonIssueDateLabel);
    return {
      ...candidate,
      issueLabelDistance: nearestLabelDistance(line, lineStartIndex, lineEndIndex, issueDateLabel),
      otherLabelDistance: nearestLabelDistance(line, lineStartIndex, lineEndIndex, nonIssueDateLabel),
      surroundingIssueLabelDistance: surroundingIssue?.distance ?? Number.POSITIVE_INFINITY,
      surroundingIssueLabelBefore: surroundingIssue?.before ?? false,
      surroundingOtherLabelDistance: surroundingOther?.distance ?? Number.POSITIVE_INFINITY,
      surroundingOtherLabelBefore: surroundingOther?.before ?? false,
    };
  });
  const explicitlyIssued = contexts
    .filter((candidate) => candidate.issueLabelDistance < candidate.otherLabelDistance)
    .sort((a, b) => a.issueLabelDistance - b.issueLabelDistance)[0];
  if (explicitlyIssued) return explicitlyIssued.value;

  const issuedNearby = contexts
    .filter((candidate) => (
      candidate.issueLabelDistance === Number.POSITIVE_INFINITY &&
      candidate.otherLabelDistance === Number.POSITIVE_INFINITY &&
      (
        candidate.surroundingIssueLabelDistance < candidate.surroundingOtherLabelDistance ||
        (
          candidate.surroundingIssueLabelBefore &&
          !candidate.surroundingOtherLabelBefore
        )
      )
    ))
    .sort((a, b) => a.surroundingIssueLabelDistance - b.surroundingIssueLabelDistance)[0];
  if (issuedNearby) return issuedNearby.value;

  return contexts.find((candidate) => (
    candidate.otherLabelDistance === Number.POSITIVE_INFINITY &&
    candidate.surroundingOtherLabelDistance === Number.POSITIVE_INFINITY
  ))?.value ?? null;
}

function cleanTitleCandidate(value: string): string | null {
  const candidate = value.replace(/\s+/g, ' ').replace(/^[\s:–—-]+|[\s:–—-]+$/g, '').trim();
  const wordCount = candidate.split(/\s+/).filter(Boolean).length;
  if (
    candidate.length < 3 ||
    candidate.length > 100 ||
    wordCount > 12 ||
    !/[A-Za-z]{2}/.test(candidate) ||
    titleBoilerplate.test(candidate) ||
    /^\d/.test(candidate)
  ) return null;
  return candidate;
}

export function findCandidateTitle(text: string): string | null {
  const lines = text.split(/[\r\n\f]+/).map((line) => line.trim()).filter(Boolean);

  for (const line of lines) {
    const labeled = line.match(titleLabel) ?? line.match(valueLabel);
    if (labeled) {
      const candidate = cleanTitleCandidate(labeled[1]);
      const explicitTitle = line.match(titleLabel) !== null;
      if (
        candidate &&
        titleTerms.test(candidate) &&
        (explicitTitle || distinctTitleTerms.test(candidate) || !issuerTerms.test(candidate))
      ) return candidate;
    }
  }

  for (const line of lines) {
    if (!titleTerms.test(line)) continue;
    const candidate = cleanTitleCandidate(line);
    if (candidate && distinctTitleTerms.test(candidate) && !issuerTerms.test(candidate)) return candidate;
  }

  return null;
}

export function extractPdfPageText(items: Array<unknown>): string {
  const lines: string[] = [];
  let line = '';
  let previousY: number | null = null;

  const finishLine = () => {
    const trimmed = line.replace(/\s+/g, ' ').trim();
    if (trimmed) lines.push(trimmed);
    line = '';
  };

  for (const item of items) {
    if (!item || typeof item !== 'object' || !('str' in item)) continue;
    const textItem = item as { str: string; hasEOL?: boolean; transform?: number[] };
    const y = textItem.transform?.[5];
    if (line && typeof y === 'number' && previousY !== null && Math.abs(y - previousY) > 2.5) {
      finishLine();
    }
    if (line && textItem.str && !/\s$/.test(line) && !/^\s/.test(textItem.str)) line += ' ';
    line += textItem.str;
    if (typeof y === 'number') previousY = y;
    if (textItem.hasEOL) finishLine();
  }
  finishLine();
  return lines.join('\n');
}

export async function extractCredentialDetailsFromPdf(file: File): Promise<CredentialPdfRecognition> {
  const [pdfjs, { default: pdfWorkerUrl }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdfDocument = await loadingTask.promise;
  try {
    const pageCount = Math.min(pdfDocument.numPages, 4);
    const pageTexts: string[] = [];
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await pdfDocument.getPage(pageNumber);
      const content = await page.getTextContent();
      pageTexts.push(extractPdfPageText(content.items));
    }

    let title = findCandidateTitle(pageTexts.slice(0, 2).join('\n'));
    let issueDate = findCandidateIssueDate(pageTexts.join('\n'));
    if (title && issueDate) return { title, issueDate, ocrUnavailable: false };

    let ocrUnavailable = false;
    let worker: Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>> | null = null;
    try {
      const [{ createWorker }, { default: tesseractWorkerUrl }] = await Promise.all([
        import('tesseract.js'),
        import('tesseract.js/dist/worker.min.js?url'),
      ]);
      worker = await createWorker('eng', 1, { workerPath: tesseractWorkerUrl, logger: () => undefined });
      for (let pageNumber = 1; pageNumber <= Math.min(pdfDocument.numPages, 2); pageNumber += 1) {
        const page = await pdfDocument.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1.7 });
        const canvas = window.document.createElement('canvas');
        const context = canvas.getContext('2d');
        if (!context) continue;
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        const result = await worker.recognize(canvas);
        canvas.width = 0;
        canvas.height = 0;
        if (!title) title = findCandidateTitle(result.data.text);
        if (!issueDate) issueDate = findCandidateIssueDate(result.data.text);
        if (title && issueDate) break;
      }
    } catch {
      ocrUnavailable = true;
    } finally {
      await worker?.terminate();
    }
    return { title, issueDate, ocrUnavailable };
  } finally {
    await loadingTask.destroy();
  }
}
