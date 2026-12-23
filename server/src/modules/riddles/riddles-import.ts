import { ApiError } from '../../shared/utils/ApiError';
import { cityDisplayName } from '../../shared/utils/cityIdentity';
import { readSheet } from 'read-excel-file/node';

export const REQUIRED_HEADERS = [
  'City name',
  'Riddle in English',
  'Answer in English',
  'Riddle in Hindi',
  'Answer in Hindi',
] as const;

/**
 * Header aliases: maps a normalized variant → the canonical normalized form.
 * This allows source files that use slightly different (but unambiguous) header
 * wording — e.g. "riddles in english" (plural) instead of "riddle in english"
 * (singular) — to be parsed correctly without modifying the source Excel files.
 *
 * Rules for adding entries here:
 *   - The mapping must be unambiguous (one clear canonical target).
 *   - Never add an alias that could reasonably mean two different things.
 *   - Additions here are additive / backward-compatible.
 */
export const HEADER_ALIASES: Record<string, string> = {
  // Plural variants seen in 8 state workbooks (Rajasthan, Sikkim, TN, Telangana,
  // Tripura, UP, Uttarakhand, West Bengal) that use "riddles in english".
  'riddles in english': 'riddle in english',
  'answers in english': 'answer in english',
  'riddles in hindi': 'riddle in hindi',
  'answers in hindi': 'answer in hindi',
  // Additional unambiguous city column aliases
  'city / district name': 'city name',
  'city/district name': 'city name',
  'city & district': 'city name',
  'city / district': 'city name',
  'district': 'city name',
};

/** Normalize text for comparison only (trim, BOM strip, collapse whitespace, case-fold). */
export function normalizeForCompare(value: unknown): string {
  return String(value ?? '')
    .replace(/\uFEFF/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizeHeader(value: unknown): string {
  const base = normalizeForCompare(value);
  // Resolve through the alias table so callers always see canonical forms.
  return HEADER_ALIASES[base] ?? base;
}

export interface TreasureHuntImportRow {
  city: string;
  clueEnglish: string;
  answerEnglish: string;
  clueHindi: string;
  answerHindi: string;
  status: 'VALID' | 'INVALID';
  error: string | null;
}

export interface TreasureHuntImportPreview {
  summary: {
    total: number;
    valid: number;
    invalid: number;
    citiesCount: number;
  };
  data: TreasureHuntImportRow[];
}

function isBlankCell(value: unknown): boolean {
  return String(value ?? '').trim() === '';
}

function isBlankRow(row: readonly unknown[] | undefined): boolean {
  if (!row || row.length === 0) return true;
  return row.every(isBlankCell);
}

function requiredColumnsPresent(normalizedToColumn: Map<string, number>): void {
  for (const header of REQUIRED_HEADERS) {
    if (!normalizedToColumn.has(normalizeHeader(header))) {
      throw new ApiError(400, `Invalid Excel Format. Missing column: ${header}`);
    }
  }
}

function canonicalLabelFor(normalized: string): string {
  for (const header of REQUIRED_HEADERS) {
    if (normalizeHeader(header) === normalized) return header;
  }
  return normalized;
}

export function buildImportPreview(rawRows: readonly (readonly unknown[])[]): TreasureHuntImportPreview {
  let headerIndex = -1;
  for (let i = 0; i < rawRows.length; i++) {
    if (!isBlankRow(rawRows[i])) {
      headerIndex = i;
      break;
    }
  }

  if (headerIndex === -1) {
    throw new ApiError(400, 'The selected Excel sheet is empty.');
  }

  const headerRow = rawRows[headerIndex].map((cell) => String(cell ?? ''));
  const normalizedToColumn = new Map<string, number>();

  headerRow.forEach((header, column) => {
    const normalized = normalizeHeader(header);
    if (!normalized) return;
    if (normalizedToColumn.has(normalized)) {
      throw new ApiError(400, `Duplicate column: ${canonicalLabelFor(normalized)}`);
    }
    normalizedToColumn.set(normalized, column);
  });

  requiredColumnsPresent(normalizedToColumn);

  const column = (normalized: string): number => normalizedToColumn.get(normalized) ?? -1;
  const cityColumn = column('city name');
  const clueEnglishColumn = column('riddle in english');
  const answerEnglishColumn = column('answer in english');
  const clueHindiColumn = column('riddle in hindi');
  const answerHindiColumn = column('answer in hindi');

  const cellAt = (row: readonly unknown[] | undefined, columnIndex: number): unknown =>
    row && columnIndex >= 0 ? row[columnIndex] : '';

  let validCount = 0;
  let invalidCount = 0;
  const citiesDetected = new Set<string>();
  const results: TreasureHuntImportRow[] = [];
  const seenRows = new Set<string>();
  const cityEnglishRiddles = new Map<string, Set<string>>();
  const cityHindiRiddles = new Map<string, Set<string>>();
  let lastCity = '';

  for (let i = headerIndex + 1; i < rawRows.length; i++) {
    const row = rawRows[i];
    const excelRow = i + 1;

    const cityCell = cellAt(row, cityColumn);
    const clueEnglishCell = cellAt(row, clueEnglishColumn);
    const answerEnglishCell = cellAt(row, answerEnglishColumn);
    const clueHindiCell = cellAt(row, clueHindiColumn);
    const answerHindiCell = cellAt(row, answerHindiColumn);

    if (
      isBlankCell(cityCell) &&
      isBlankCell(clueEnglishCell) &&
      isBlankCell(answerEnglishCell) &&
      isBlankCell(clueHindiCell) &&
      isBlankCell(answerHindiCell)
    ) {
      continue;
    }

    const cityText = String(cityCell ?? '').trim();
    if (cityText) {
      lastCity = cityText;
    }
    const city = lastCity ? cityDisplayName(lastCity) : '';

    let status: 'VALID' | 'INVALID' = 'VALID';
    let error: string | null = null;

    if (!city) {
      status = 'INVALID';
      error = `Row ${excelRow}: City name is required because no previous city is available.`;
    } else if (isBlankCell(clueEnglishCell)) {
      status = 'INVALID';
      error = `Row ${excelRow}: Riddle in English is required`;
    } else if (isBlankCell(answerEnglishCell)) {
      status = 'INVALID';
      error = `Row ${excelRow}: Answer in English is required`;
    } else if (isBlankCell(clueHindiCell)) {
      status = 'INVALID';
      error = `Row ${excelRow}: Riddle in Hindi is required`;
    } else if (isBlankCell(answerHindiCell)) {
      status = 'INVALID';
      error = `Row ${excelRow}: Answer in Hindi is required`;
    }

    const clueEnglish = String(clueEnglishCell ?? '').trim();
    const answerEnglish = String(answerEnglishCell ?? '').trim();
    const clueHindi = String(clueHindiCell ?? '').trim();
    const answerHindi = String(answerHindiCell ?? '').trim();

    if (status === 'VALID') {
      // Duplicate detection compares normalized values only — stored content is never rewritten.
      const rowKey = [
        normalizeForCompare(city),
        normalizeForCompare(clueEnglish),
        normalizeForCompare(answerEnglish),
        normalizeForCompare(clueHindi),
        normalizeForCompare(answerHindi),
      ].join('|');
      const enRiddleKey = normalizeForCompare(clueEnglish);
      const hiRiddleKey = normalizeForCompare(clueHindi);

      let duplicate = false;
      if (seenRows.has(rowKey)) {
        status = 'INVALID';
        error = `Row ${excelRow}: Duplicate row (same city, riddle and answers as a previous row)`;
        duplicate = true;
      } else if (cityEnglishRiddles.get(city)?.has(enRiddleKey)) {
        status = 'INVALID';
        error = `Row ${excelRow}: Duplicate Riddle in English for ${city}.`;
        duplicate = true;
      } else if (cityHindiRiddles.get(city)?.has(hiRiddleKey)) {
        status = 'INVALID';
        error = `Row ${excelRow}: Duplicate Riddle in Hindi for ${city}.`;
        duplicate = true;
      }

      if (!duplicate) {
        seenRows.add(rowKey);
        if (!cityEnglishRiddles.has(city)) cityEnglishRiddles.set(city, new Set());
        cityEnglishRiddles.get(city)!.add(enRiddleKey);
        if (!cityHindiRiddles.has(city)) cityHindiRiddles.set(city, new Set());
        cityHindiRiddles.get(city)!.add(hiRiddleKey);
      }
    }

    if (status === 'VALID') {
      validCount++;
      citiesDetected.add(city);
    } else {
      invalidCount++;
    }

    results.push({
      city,
      clueEnglish,
      answerEnglish,
      clueHindi,
      answerHindi,
      status,
      error,
    });
  }

  if (results.length === 0) {
    throw new ApiError(400, 'The selected Excel sheet is empty.');
  }

  return {
    summary: {
      total: results.length,
      valid: validCount,
      invalid: invalidCount,
      citiesCount: citiesDetected.size,
    },
    data: results,
  };
}

function formatCellValue(cell: unknown): string {
  if (cell === null || cell === undefined) return '';
  if (cell instanceof Date) return cell.toISOString();
  return String(cell);
}

export async function treasureHuntRowsFromWorkbook(fileBuffer: Buffer): Promise<Array<Array<unknown>>> {
  if (
    fileBuffer.length >= 4 &&
    fileBuffer[0] === 0xd0 &&
    fileBuffer[1] === 0xcf &&
    fileBuffer[2] === 0x11 &&
    fileBuffer[3] === 0xe0
  ) {
    throw new ApiError(
      400,
      'Legacy binary .xls files are not supported. Please save your spreadsheet as .xlsx and re-upload.',
    );
  }

  let rows: Array<Array<unknown>>;
  try {
    rows = await readSheet(fileBuffer, { trim: false });
  } catch {
    throw new ApiError(
      400,
      'Could not read this Excel file. Make sure it is a valid .xlsx file.',
    );
  }

  if (!rows || rows.length === 0) {
    throw new ApiError(400, 'The selected Excel sheet is empty.');
  }

  return rows.map((row) => row.map(formatCellValue));
}

export async function validateTreasureHuntExcelFile(fileBuffer: Buffer): Promise<TreasureHuntImportPreview> {
  return buildImportPreview(await treasureHuntRowsFromWorkbook(fileBuffer));
}