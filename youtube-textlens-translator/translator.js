// Core Subtitle Translation Logic

/**
 * Parses SRT content into an array of subtitle blocks.
 * Each block: { index: number, time: string, text: string }
 */
function parseSRT(content) {
  const normalized = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/^WEBVTT[^\n]*(?:\n\n)?/i, '');

  return normalized
    .split(/\n\s*\n/)
    .map((rawBlock) => rawBlock.split('\n').map((line) => line.trim()).filter(Boolean))
    .map((lines, fallbackIndex) => {
      const timeLineIndex = lines.findIndex((line) => line.includes('-->'));
      if (timeLineIndex < 0) return null;

      const rawIndex = lines.slice(0, timeLineIndex).find((line) => /^\d+$/.test(line));
      const index = rawIndex ? parseInt(rawIndex, 10) : fallbackIndex + 1;
      const textLines = lines.slice(timeLineIndex + 1);

      return {
        index,
        time: lines[timeLineIndex],
        text: textLines.join(' ').replace(/\s+/g, ' ').trim(),
        textLines
      };
    })
    .filter(Boolean);
}

/**
 * Creates chunks from the parsed blocks.
 */
function chunkBlocks(blocks, chunkSize = 40) {
  const chunks = [];
  for (let i = 0; i < blocks.length; i += chunkSize) {
    chunks.push(blocks.slice(i, i + chunkSize));
  }
  return chunks;
}

/**
 * Formats a block chunk into a prompt for the model.
 */
function formatPrompt(chunk) {
  const lines = chunk.map(b => `${b.index}: ${b.text}`).join('\n');
  
  return `You are an expert subtitle translator. Translate the following English subtitle blocks into fluent, natural, and idiomatic Persian (Farsi).
Maintain the exact index prefix and structure. Do NOT add notes, explanations, or change the indexes.
Return exactly ${chunk.length} translated lines. Every requested index must appear exactly once.
Translate every line to Persian. Do not leave any English sentence untranslated.
Do not copy the English source unless it is a proper noun, brand, URL, or technical token that should remain unchanged.
Do not add Markdown, comments, notes, apologies, summaries, or explanations.
Keep special tags like [Music] or [Applause] in their appropriate Persian equivalents (e.g. [موسیقی] or [تشویق]).
Correct any clear speech-to-text spelling/names errors (e.g. edit names of players or teams if they are obviously misspelled in the English transcript).

Format the output strictly as:
[index]: [Persian Translation]

Here are the lines to translate:
${lines}`;
}

/**
 * Calls OpenAI-compatible completion API (like OpenRouter or Liara)
 */
async function callOpenAICompatibleAPI(baseURL, apiKey, modelName, prompt) {
  const url = `${baseURL.replace(/\/$/, '')}/chat/completions`;
  
  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${apiKey}`
  };
  
  // Add OpenRouter specific headers if calling OpenRouter
  if (baseURL.includes('openrouter.ai')) {
    headers['HTTP-Referer'] = 'https://github.com/espitman/TextLens';
    headers['X-Title'] = 'TextLens Subtitle Translator';
  }
  
  const response = await fetch(url, {
    method: 'POST',
    headers: headers,
    body: JSON.stringify({
      model: modelName,
      messages: [
        {
          role: 'system',
          content: 'Return only indexed Persian subtitle lines. No explanations, no Markdown, no omitted indexes.'
        },
        { role: 'user', content: prompt }
      ],
      temperature: 0,
      max_tokens: 4096
    })
  });
  
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`API Error (${response.status}): ${errText}`);
  }
  
  const data = await response.json();
  try {
    return data.choices[0].message.content;
  } catch (e) {
    throw new Error("Invalid response format from API");
  }
}

/**
 * Parses the translated response and maps indexes to their Persian translations.
 */
function parseTranslationResponse(responseText, progressMap, allowedIndexes = null) {
  const parsed = parseTranslationResponseToMap(responseText, allowedIndexes);
  for (const [index, text] of parsed.entries()) {
    progressMap[index] = text;
  }

  return parsed.size;
}

function parseTranslationResponseToMap(responseText, allowedIndexes = null) {
  const lines = responseText.split('\n');
  const allowed = allowedIndexes ? new Set(allowedIndexes) : null;
  const parsed = new Map();
  let currentIndex = null;
  let currentText = [];

  const normalizeDigits = (value) => String(value)
    .replace(/[۰-۹]/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))
    .replace(/[٠-٩]/g, (digit) => '٠١٢٣٤٥٦٧٨٩'.indexOf(digit));

  const flush = () => {
    if (currentIndex === null) return;
    if (allowed && !allowed.has(currentIndex)) {
      currentIndex = null;
      currentText = [];
      return;
    }

    const text = currentText.join(' ').replace(/\s+/g, ' ').trim();
    if (text) {
      parsed.set(currentIndex, text);
    }
    currentIndex = null;
    currentText = [];
  };
  
  for (const line of lines) {
    const trimmed = line.trim();
    const match = trimmed.match(/^(?:[-*]\s*)?\[?([0-9۰-۹٠-٩]+)\]?\s*(?::|\.|\)|-|–|—)\s*(.*)$/);
    if (match) {
      flush();
      currentIndex = parseInt(normalizeDigits(match[1]), 10);
      currentText = [match[2].trim()].filter(Boolean);
    } else if (currentIndex !== null && trimmed) {
      currentText.push(trimmed);
    }
  }
  flush();

  return parsed;
}

function missingTranslations(blocks, progressMap) {
  return blocks.filter((block) => !String(progressMap[block.index] || '').trim());
}

function hasPersianLetter(text) {
  return /[\u0600-\u06FF]/.test(text);
}

function latinLetterCount(text) {
  return (String(text).match(/[A-Za-z]/g) || []).length;
}

function persianLetterCount(text) {
  return (String(text).match(/[\u0600-\u06FF]/g) || []).length;
}

function containsModelMeta(text) {
  return /\b(note|translation|translated|subtitle|subtitles|persian|farsi|here are|i['’]?ve|i have|apolog|sorry|markdown)\b/i.test(text)
    || /\*\*|```/.test(text);
}

function isLikelyUntranslated(sourceText, translatedText) {
  const source = String(sourceText || '').trim();
  const text = String(translatedText || '').trim();
  if (!text) return true;
  if (containsModelMeta(text)) return true;
  if (!hasPersianLetter(text)) {
    return latinLetterCount(source) > 8 || latinLetterCount(text) > 8;
  }

  const latin = latinLetterCount(text);
  const persian = persianLetterCount(text);
  return latin > 24 && latin > persian * 0.75;
}

function findInvalidTranslations(blocks, progressMap) {
  return blocks.filter((block) => isLikelyUntranslated(block.text, progressMap[block.index]));
}

function validateTranslationMap(blocks, translatedMap) {
  const issues = [];
  const seen = new Set();

  for (const block of blocks) {
    const text = translatedMap && typeof translatedMap.get === 'function'
      ? translatedMap.get(block.index)
      : translatedMap[block.index];

    if (seen.has(block.index)) {
      issues.push({ block, reason: 'duplicate-index' });
    }
    seen.add(block.index);

    if (!String(text || '').trim()) {
      issues.push({ block, reason: 'missing' });
    } else if (isLikelyUntranslated(block.text, text)) {
      issues.push({ block, reason: 'invalid-or-untranslated' });
    }
  }

  return issues;
}

function commitTranslations(progressMap, translatedMap) {
  for (const [index, text] of translatedMap.entries()) {
    progressMap[index] = text;
  }
}

function summarizeIssues(issues, limit = 12) {
  return issues
    .slice(0, limit)
    .map((issue) => `${issue.block.index} (${issue.reason})`)
    .join(', ');
}

/**
 * Reconstructs the translated blocks back into a valid SRT string.
 */
function compileSRT(blocks, progressMap) {
  const lines = [];
  for (const b of blocks) {
    const translation = progressMap[b.index] || '';
    lines.push(`${b.index}`);
    lines.push(`${b.time}`);
    lines.push(`${translation}`);
    lines.push(''); // Empty line separator
  }
  return lines.join('\n');
}

// Export for renderer UI
window.SubtitleTranslator = {
  parseSRT,
  chunkBlocks,
  formatPrompt,
  callOpenAICompatibleAPI,
  parseTranslationResponse,
  parseTranslationResponseToMap,
  missingTranslations,
  findInvalidTranslations,
  validateTranslationMap,
  commitTranslations,
  summarizeIssues,
  compileSRT
};
