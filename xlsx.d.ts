declare module 'xlsx' {
  export type WorkSheet = any
  export type WorkBook = any
  export const utils: {
    json_to_sheet: (data: any[]) => WorkSheet
    book_new: () => WorkBook
    book_append_sheet: (workbook: WorkBook, sheet: WorkSheet, name: string) => void
  }
  export function writeFile(workbook: WorkBook, filename: string): void
}
