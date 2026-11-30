export type PrintLayout = '1-up' | '2-up' | '4-up';

const pagesPerSheet: Record<PrintLayout, number> = {
  '1-up': 1,
  '2-up': 2,
  '4-up': 4,
};

export function countPrintSheets(pages: number, copies: number, layout: PrintLayout) {
  return Math.ceil(pages / pagesPerSheet[layout]) * copies;
}

export function printSheetRate(color: 'bw' | 'color') {
  return color === 'color' ? 750 : 500;
}
