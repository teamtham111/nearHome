/** Whether the input is just a web address, with nothing copied from the page. */
export function isOnlyLink(input: string): boolean {
  return /^(?:https?:\/\/|www\.)\S+$/i.test(input.trim());
}
