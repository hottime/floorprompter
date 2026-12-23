import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import mammoth from 'mammoth';
import type { ScriptSegment } from '../hooks/useScriptMatcher';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

export function parseRawTextToSegments(rawText: string): ScriptSegment[] {
  const lines = rawText.replace(/\r\n|\r/g, '\n').split('\n');
  const result: ScriptSegment[] = [];
  let idx = 0;

  for (const line of lines) {
    const stripped = line.trim();
    if (!stripped) {
      if (result.length > 0) {
        result[result.length - 1].paragraphGap = true;
      }
      continue;
    }

    const sentences = stripped.split(/(?<=[.?!])\s+/).filter((s) => s.trim());
    sentences.forEach((s, sIdx) => {
      result.push({
        id: idx++,
        text: s.trim(),
        breakAfter: sIdx === sentences.length - 1,
        paragraphGap: false,
      });
    });
  }

  return result;
}

export async function parseFileClientSide(file: File): Promise<ScriptSegment[]> {
  const ext = file.name.toLowerCase().split('.').pop();

  if (ext === 'txt' || ext === 'md') {
    const text = await file.text();
    return parseRawTextToSegments(text);
  }

  if (ext === 'docx') {
    const arrayBuffer = await file.arrayBuffer();
    const { value } = await mammoth.extractRawText({ arrayBuffer });
    return parseRawTextToSegments(value);
  }

  if (ext === 'pdf') {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const pages: string[] = [];

    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      let pageText = '';
      let lastY: number | null = null;

      for (const item of content.items as any[]) {
        if (lastY !== null && Math.abs(item.transform[5] - lastY) > 6) {
          pageText += '\n';
        }
        pageText += item.str + ' ';
        lastY = item.transform[5];
      }
      pages.push(pageText);
    }
    return parseRawTextToSegments(pages.join('\n\n'));
  }

  throw new Error('지원하지 않는 형식입니다. PDF, DOCX, MD, TXT 파일을 사용해 주세요.');
}
