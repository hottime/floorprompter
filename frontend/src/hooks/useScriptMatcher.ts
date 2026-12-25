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

function computeLcsWithSpan<T>(a: T[], b: T[]): { length: number; firstIdx: number; lastIdx: number } {
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0) return { length: 0, firstIdx: -1, lastIdx: -1 };

  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  let i = m;
  let j = n;
  let firstIdx = -1;
  let lastIdx = -1;

  while (i > 0 && j > 0) {
    if (a[i - 1] === b[j - 1]) {
      if (lastIdx === -1) lastIdx = j - 1;
      firstIdx = j - 1;
      i--;
      j--;
    } else if (dp[i - 1][j] >= dp[i][j - 1]) {
      i--;
    } else {
      j--;
    }
  }

  return { length: dp[m][n], firstIdx, lastIdx };
}

interface MatchRatioResult {
  ratio: number;
  progress: number;
  reachedEnd: boolean;
}

function evaluateCjkMatch(fifoSlice: string, targetText: string): MatchRatioResult {
  const sCjk = extractCjkSyllables(fifoSlice);
  const tCjk = extractCjkSyllables(targetText);

  if (sCjk.length < 3 || tCjk.length < 2) {
    return { ratio: 0, progress: 0, reachedEnd: false };
  }

  // "~습니다/~입니다" 같은 공통 종결어미만으로 오작동하지 않도록 끝 5음절(실질 어간 포함) 기준 체크
  const tailKey = tCjk.slice(-Math.min(5, tCjk.length));
  const reachedEnd = tailKey.length >= 3 && sCjk.includes(tailKey);

  const directInTarget = tCjk.indexOf(sCjk);
  if (directInTarget !== -1) {
    const prog = Math.min(1, (directInTarget + sCjk.length) / tCjk.length);
    return {
      ratio: 1.0,
      progress: prog,
      reachedEnd: reachedEnd || prog >= 0.90,
    };
  }
  if (sCjk.includes(tCjk) && tCjk.length >= 3) {
    return { ratio: 1.0, progress: 1.0, reachedEnd: true };
  }

  const sArr = sCjk.split('');
  const tArr = tCjk.split('');
  const { length: lcs, firstIdx, lastIdx } = computeLcsWithSpan(sArr, tArr);

  if (lcs < 3) return { ratio: 0, progress: 0, reachedEnd: false };

  const span = lastIdx !== -1 && firstIdx !== -1 ? lastIdx - firstIdx + 1 : tArr.length;
  const rawRatio = lcs / Math.min(sArr.length, tArr.length);
  const density = lcs / Math.max(span, 1);
  const ratio = rawRatio * 0.7 + density * 0.3;
  const progress = lastIdx !== -1 ? Math.min(1, (lastIdx + 1) / tArr.length) : Math.min(1, lcs / tArr.length);

  return {
    ratio,
    progress,
    reachedEnd: reachedEnd || (ratio >= 0.80 && progress >= 0.90),
  };
}

function evaluateEnglishHybridMatch(fifoSlice: string, targetText: string): MatchRatioResult {
  const tWords = tokenizeEnglish(targetText);
  if (tWords.length === 0) return { ratio: 0, progress: 0, reachedEnd: false };

  let bestRatio = 0;
  let bestProgress = 0;
  let reachedEnd = false;

  // A. 영문 단어 직접 LCS 비교
  const sEnWords = tokenizeEnglish(fifoSlice);
  if (sEnWords.length >= 2) {
    // 마지막 2단어가 순서대로 일치할 때만 문장 끝 도달 인정
    if (tWords.length >= 2) {
      const lastTwo = tWords.slice(-2).join(' ');
      if (sEnWords.join(' ').includes(lastTwo)) reachedEnd = true;
    }

    const { length: lcsWords, firstIdx, lastIdx } = computeLcsWithSpan(sEnWords, tWords);
    if (lcsWords >= 2) {
      const span = lastIdx !== -1 && firstIdx !== -1 ? lastIdx - firstIdx + 1 : tWords.length;
      const rawRatio = lcsWords / Math.min(sEnWords.length, tWords.length);
      const density = lcsWords / Math.max(span, 1);
      const wordRatio = rawRatio * 0.7 + density * 0.3;
      const progress = lastIdx !== -1 ? Math.min(1, (lastIdx + 1) / tWords.length) : Math.min(1, lcsWords / tWords.length);

      if (wordRatio > bestRatio) {
        bestRatio = wordRatio;
        bestProgress = progress;
      }
      if (wordRatio >= 0.80 && progress >= 0.90) reachedEnd = true;
    }
  }

  // B. 한글 발음 초성 시퀀스 LCS 비교
  const sCjk = extractCjkSyllables(fifoSlice);
  const spokenChoArr = getKoreanChoseongSequence(sCjk).split('');
  const targetChoStr = tWords
    .map((w) => englishWordToChoseong(w))
    .filter((c) => c.length > 0)
    .join('');
  const targetChoArr = targetChoStr.split('');

  if (spokenChoArr.length >= 5 && targetChoArr.length >= 4) {
    // 마지막 초성 4개가 정확히 포함되어야 문장 끝 도달 인정 (우연한 2~3자음 튐 차단)
    const tailCho = targetChoStr.slice(-Math.min(4, targetChoStr.length));
    if (tailCho.length >= 4 && spokenChoArr.join('').slice(-7).includes(tailCho)) {
      reachedEnd = true;
    }

    const { length: lcsCho, firstIdx, lastIdx } = computeLcsWithSpan(spokenChoArr, targetChoArr);
    if (lcsCho >= 4) {
      const span = lastIdx !== -1 && firstIdx !== -1 ? lastIdx - firstIdx + 1 : targetChoArr.length;
      const rawRatio = lcsCho / Math.min(spokenChoArr.length, targetChoArr.length);
      const density = lcsCho / Math.max(span, 1);
      const choRatio = rawRatio * 0.65 + density * 0.35;
      const progress = lastIdx !== -1 ? Math.min(1, (lastIdx + 1) / targetChoArr.length) : Math.min(1, lcsCho / targetChoArr.length);

      if (choRatio > bestRatio) {
        bestRatio = choRatio;
        bestProgress = progress;
      }
      if (choRatio >= 0.80 && progress >= 0.90) reachedEnd = true;
    }
  }

  return { ratio: bestRatio, progress: bestProgress, reachedEnd };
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

      const safeVisStart = Math.max(0, visibleStart ?? activeId);
      const safeVisEnd = Math.min(
        segments.length - 1,
        visibleEnd ?? Math.min(activeId + 6, segments.length - 1)
      );

      const evaluateSegment = (segText: string): MatchRatioResult => {
        const koSyllables = extractCjkSyllables(segText);
        const enWords = tokenizeEnglish(segText);

        const hasKo = koSyllables.length > 0;
        const hasEn = enWords.length > 0;

        if (hasKo && !hasEn) {
          return evaluateCjkMatch(fifoSliceText, segText);
        }
        if (!hasKo && hasEn) {
          return evaluateEnglishHybridMatch(fifoSliceText, segText);
        }

        const cjkRes = evaluateCjkMatch(fifoSliceText, segText);
        const enRes = evaluateEnglishHybridMatch(fifoSliceText, segText);

        const endsWithEnglish = /[a-zA-Z]{2,}[^가-힣a-zA-Z]*$/.test(segText);
        const reachedEnd = endsWithEnglish ? enRes.reachedEnd : cjkRes.reachedEnd;

        const ratio = Math.max(cjkRes.ratio, enRes.ratio);
        const progress = endsWithEnglish
          ? Math.max(cjkRes.progress * 0.4, enRes.progress)
          : Math.max(enRes.progress * 0.4, cjkRes.progress);

        return { ratio, progress, reachedEnd };
      };

      // 1. 현재 문장(activeId) 평가
      const currentRes = evaluateSegment(segments[activeId].text);
      if (currentRes.ratio >= 0.40) {
        setSubProgress((prev) => Math.max(prev, currentRes.progress));
      }

      // 2. 화면 내 다른 문장(건너뛰기 또는 다음 문장) 80% 이상 일치 시 이동
      const searchStart = isManualMode ? safeVisStart : activeId + 1;
      const searchEnd = safeVisEnd;

      let bestId = -1;
      let bestRatio = 0;
      let bestProgress = 0;

      for (let i = searchStart; i <= searchEnd; i++) {
        if (i === activeId) continue;
        const res = evaluateSegment(segments[i].text);
        if (res.ratio >= 0.80 && res.ratio > bestRatio) {
          bestRatio = res.ratio;
          bestId = i;
          bestProgress = res.progress;
        }
      }

      if (bestId !== -1) {
        setActiveId(bestId);
        setSubProgress(bestProgress);
        setStatus('listening');
        if (isManualMode) onRelocated?.();
        return;
      }

      // 3. 현재 문장 끝부분 도달 + 78% 이상 일치 시에만 다음 1줄로 전진 (여기저기 연쇄 튐 차단)
      if (!isManualMode && currentRes.reachedEnd && currentRes.ratio >= 0.78) {
        if (activeId + 1 < segments.length) {
          setActiveId(activeId + 1);
          setSubProgress(0);
          setStatus('listening');
          return;
        }
      }

      if (currentRes.ratio >= 0.40) {
        setStatus('listening');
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
