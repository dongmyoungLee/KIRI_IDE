declare global {
  interface Window { api: import('@shared/ipc').Api }
}
export {}
