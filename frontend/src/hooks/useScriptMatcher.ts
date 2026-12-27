import { useState, useCallback } from 'react';

export type SupportedLang = 'ko-KR' | 'en-US' | 'ja-JP' | 'zh-CN';

export interface ScriptSegment {
  id: number;
  text: string;
  breakAfter?: boolean;
  paragraphGap?: boolean;
}

const EN_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'else', 'when',
  'at', 'by', 'for', 'with', 'about', 'against', 'between', 'into',
  'through', 'during', 'before', 'after', 'above', 'below', 'to', 'from',
  'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under', 'again',
  'further', 'once', 'here', 'there', 'where', 'why', 'how', 'all', 'any',
  'both', 'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no',
  'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very',
  'can', 'will', 'just', 'should', 'now', 'is', 'am', 'are', 'was', 'were',
  'be', 'been', 'being', 'have', 'has', 'had', 'having', 'do', 'does', 'did',
  'doing', 'of', 'it', 'its', 'this', 'that', 'these', 'those', 'i', 'me',
  'my', 'we', 'our', 'you', 'your', 'he', 'him', 'his', 'she', 'her', 'they',
  'them', 'their', 'what', 'which', 'who', 'whom', 'as', 'until', 'while'
]);

export function detectScriptLanguage(segments: { text: string }[]): SupportedLang {
  const sample = segments.slice(0, 15).map((s) => s.text).join(' ');
  const koCount = (sample.match(/[가-힣]/g) || []).length;
  const jaCount = (sample.match(/[\u3040-\u30ff]/g) || []).length;
  const zhCount = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
  const enCount = (sample.match(/[a-zA-Z]/g) || []).length;

  if (jaCount > 2 && jaCount >= koCount) return 'ja-JP';
  if (zhCount > 4 && koCount === 0 && jaCount === 0) return 'zh-CN';
  if (enCount > koCount * 2) return 'en-US';
  return 'ko-KR';
}

function stripUnspokenParentheticals(text: string): string {
  const stripped = text
    .replace(/\([^)]*\)/g, ' ')
    .replace(/（[^）]*）/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return stripped.length >= 2 ? stripped : text;
}

const extractCjkSyllables = (str: string) =>
  str.replace(/[^가-힣\u3040-\u30ff\u4e00-\u9fff0-9]/g, '').toLowerCase();

const tokenizeEnglish = (str: string): string[] =>
  str
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);

const CHOSEONG_CODES = [
  'g', 'g', 'n', 'd', 'd', 'r', 'm', 'b', 'b', 's', 's', '', 'j', 'j', 'ch', 'k', 't', 'p', 'h'
];

function getKoreanChoseongSequence(koStr: string): string {
  let seq = '';
  for (let i = 0; i < koStr.length; i++) {
    const code = koStr.charCodeAt(i);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const choIdx = Math.floor((code - 0xac00) / 588);
      seq += CHOSEONG_CODES[choIdx];
    }
  }
  return seq;
}

function englishWordToChoseong(enWord: string): string {
  const w = enWord.toLowerCase();
  if (EN_STOPWORDS.has(w) || w.length < 2) return '';

  if (w.startsWith('thank')) return 'dk';
  if (w.startsWith('welcome')) return 'km';
  if (w.startsWith('listen')) return 'rsn';
  if (w.startsWith('present')) return 'prjts';
  if (w.startsWith('hello')) return 'hr';
  if (w.startsWith('today')) return 'td';

  return w
    .replace(/tion|sion/g, 's')
    .replace(/th/g, 's')
    .replace(/sh/g, 's')
    .replace(/ch/g, 'ch')
    .replace(/ph/g, 'p')
    .replace(/ck/g, 'k')
    .replace(/[aeiouwy]/g, '')
    .replace(/l/g, 'r')
    .replace(/v|f/g, 'b')
    .replace(/z/g, 's')
    .replace(/c|q/g, 'k')
    .replace(/(.)\1+/g, '$1')
    .slice(0, 3);
}

function toOrderedTokens(text: string): string[] {
  const cleaned = stripUnspokenParentheticals(text);
  const rawParts = cleaned
    .toLowerCase()
    .replace(/[^가-힣\u3040-\u30ff\u4e00-\u9fffa-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);

  const tokens: string[] = [];
  for (const part of rawParts) {
    if (/[가-힣\u3040-\u30ff\u4e00-\u9fff]/.test(part)) {
      const cjk = extractCjkSyllables(part);
      for (const ch of cjk) tokens.push(ch);
    } else if (/[a-z0-9]/.test(part)) {
      tokens.push(part);
    }
  }
  return tokens;
}

function findOrderedSpanLimited(
  queryTokens: string[],
  targetTokens: string[],
  startOffset: number,
  maxJump = 4
): { matchedCount: number; lastIdx: number } {
  let searchFrom = startOffset;
  let matchedCount = 0;
  let lastIdx = -1;

  for (const qt of queryTokens) {
    const limit = matchedCount === 0 ? targetTokens.length : Math.min(targetTokens.length, searchFrom + maxJump);
    let foundIdx = -1;
    for (let k = searchFrom; k < limit; k++) {
      if (targetTokens[k] === qt) {
        foundIdx = k;
        break;
      }
    }

    if (foundIdx !== -1) {
      matchedCount++;
      lastIdx = foundIdx;
      searchFrom = foundIdx + 1;
    }
  }

  return { matchedCount, lastIdx };
}

/**
 * 특정 대상 문장(targetTokens) 안에서 queryTokens가 순서대로 얼마나 일치하는지 직접 검증
 */
function matchAgainstSingleSegment(
  queryTokens: string[],
  targetTokens: string[],
  queryRawText: string,
  targetRawText: string
): { orderRatio: number; matchedCount: number; lastMatchedIdx: number } {
  if (queryTokens.length === 0 || targetTokens.length === 0) {
    return { orderRatio: 0, matchedCount: 0, lastMatchedIdx: -1 };
  }

  let bestMatched = 0;
  let bestLastIdx = -1;

  const anchorTokens = queryTokens.slice(0, Math.min(3, queryTokens.length));
  for (let aIdx = 0; aIdx < anchorTokens.length; aIdx++) {
    const anchor = anchorTokens[aIdx];
    let pos = targetTokens.indexOf(anchor, 0);
    while (pos !== -1) {
      const res = findOrderedSpanLimited(queryTokens.slice(aIdx), targetTokens, pos, 4);
      if (res.matchedCount > bestMatched) {
        bestMatched = res.matchedCount;
        bestLastIdx = res.lastIdx;
      }
      pos = targetTokens.indexOf(anchor, pos + 1);
    }
  }

  let orderRatio = bestMatched / queryTokens.length;

  // 영어 문장을 한글 음차로 인식한 경우 보조 확인 (최소 6자음 이상일 때만 허용)
  const sCjk = extractCjkSyllables(queryRawText);
  const spokenCho = getKoreanChoseongSequence(sCjk);
  const tEnWords = tokenizeEnglish(stripUnspokenParentheticals(targetRawText));
  const targetCho = tEnWords.map(englishWordToChoseong).filter(Boolean).join('');

  if (spokenCho.length >= 6 && targetCho.length >= 6) {
    const spokenChoArr = spokenCho.split('');
    const targetChoArr = targetCho.split('');
    const choRes = findOrderedSpanLimited(spokenChoArr, targetChoArr, 0, 4);

    if (choRes.matchedCount >= 6) {
      const choRatio = choRes.matchedCount / spokenChoArr.length;
      if (choRatio > orderRatio) {
        orderRatio = choRatio;
        bestMatched = choRes.matchedCount;
        const approxProg = (choRes.lastIdx + 1) / targetChoArr.length;
        bestLastIdx = Math.min(targetTokens.length - 1, Math.floor(targetTokens.length * approxProg));
      }
    }
  }

  return { orderRatio, matchedCount: bestMatched, lastMatchedIdx: bestLastIdx };
}

export function useScriptMatcher(segments: ScriptSegment[], _lang: SupportedLang) {
  const [activeId, setActiveId] = useState<number>(0);
  const [subProgress, setSubProgress] = useState<number>(0);
  const [status, setStatus] = useState<'listening' | 'paused_offscript'>('listening');

  const matchSpokenText = useCallback(
    (
      fifoSliceText: string,
      visibleStart?: number,
      visibleEnd?: number,
      isManualMode?: boolean,
      onRelocated?: () => void
    ) => {
      if (!segments.length || !fifoSliceText.trim()) return;

      const fifoTokens = toOrderedTokens(fifoSliceText);
      if (fifoTokens.length === 0) return;

      const safeVisStart = Math.max(0, visibleStart ?? activeId);
      const safeVisEnd = Math.min(
        segments.length - 1,
        visibleEnd ?? Math.min(activeId + 6, segments.length - 1)
      );

      // 1. 현재 읽고 있는 문장(activeId) 자체와 직접 비교
      const curTokens = toOrderedTokens(segments[activeId].text);
      const curMatch = matchAgainstSingleSegment(
        fifoTokens,
        curTokens,
        fifoSliceText,
        segments[activeId].text
      );

      if (curMatch.orderRatio >= 0.45 && curMatch.lastMatchedIdx !== -1) {
        const prog = Math.min(1, (curMatch.lastMatchedIdx + 1) / Math.max(curTokens.length, 1));
        setSubProgress((prev) => Math.max(prev, prog));
      }

      // 2. 자동 추적 모드일 때 점프/전진 조건 엄격 검증:
      if (!isManualMode) {
        // 2-A. 현재 문장(activeId)과 FIFO가 65% 이상 순서대로 일치하고 있다면
        // 화자가 아직 현재 문장 내부를 읽고 있으므로 절대 다음 문장으로 점프하지 않음!
        if (curMatch.orderRatio >= 0.65 && curMatch.matchedCount >= 4) {
          setStatus('listening');
          return;
        }

        // 2-B. 바로 다음 문장(activeId + 1)으로의 전진 조건:
        // "점프하려는 다음 문장(activeId + 1) 자체에 실제로 FIFO의 최신 발화가 순서대로 일치할 때만" 전진!
        if (activeId + 1 < segments.length) {
          const nextTokens = toOrderedTokens(segments[activeId + 1].text);
          // 화자가 방금 말한 최신 3단어(FIFO 뒷부분)가 다음 문장에 실제로 들어있는지 직접 검사
          const recentWords = fifoSliceText.trim().split(/\s+/).slice(-3).join(' ');
          const recentTokens = toOrderedTokens(recentWords);

          const nextDirectMatch = matchAgainstSingleSegment(
            recentTokens,
            nextTokens,
            recentWords,
            segments[activeId + 1].text
          );

          // 다음 문장 자체에서 최소 4토큰 이상 & 80% 이상 순서대로 일치해야만 비로소 한 칸 전진
          if (nextDirectMatch.matchedCount >= 4 && nextDirectMatch.orderRatio >= 0.80) {
            const nextProg =
              nextDirectMatch.lastMatchedIdx !== -1
                ? Math.min(1, (nextDirectMatch.lastMatchedIdx + 1) / Math.max(nextTokens.length, 1))
                : 0;
            setActiveId(activeId + 1);
            setSubProgress(nextProg);
            setStatus('listening');
            return;
          }
        }

        // 현재 문장도 아직 일부(40% 이상) 맞고 있으면 대기 유지
        if (curMatch.orderRatio >= 0.40) {
          setStatus('listening');
          return;
        }
      }

      // 3. 건너뛰기 점프 탐색 (현재 문장도 안 맞고 바로 다음 문장도 안 맞을 때만 실행)
      // 점프 대상 문장 자체에서 FIFO가 최소 6토큰 이상 & 85% 이상 순서대로 일치할 때만 점프 허용
      const searchStart = isManualMode ? safeVisStart : activeId + 2;
      const searchEnd = safeVisEnd;

      let bestId = -1;
      let bestRatio = 0;
      let bestProg = 0;

      for (let i = searchStart; i <= searchEnd; i++) {
        if (i === activeId) continue;
        const targetTokens = toOrderedTokens(segments[i].text);
        const res = matchAgainstSingleSegment(fifoTokens, targetTokens, fifoSliceText, segments[i].text);

        if (res.matchedCount >= 6 && res.orderRatio >= 0.85 && res.orderRatio > bestRatio) {
          bestRatio = res.orderRatio;
          bestId = i;
          bestProg =
            res.lastMatchedIdx !== -1
              ? Math.min(1, (res.lastMatchedIdx + 1) / Math.max(targetTokens.length, 1))
              : 0;
        }
      }

      if (bestId !== -1) {
        setActiveId(bestId);
        setSubProgress(bestProg);
        setStatus('listening');
        if (isManualMode) onRelocated?.();
        return;
      }

      setStatus('paused_offscript');
    },
    [activeId, segments]
  );

  const jumpToSegment = useCallback((id: number) => {
    setActiveId(id);
    setSubProgress(0);
  }, []);

  return { activeId, subProgress, jumpToSegment, status, matchSpokenText };
}
