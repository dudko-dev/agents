// A URL or base path without its trailing slashes. A loop: `/\/+$/` takes quadratic time on a
// long run of slashes, and both are a caller's input.
export const trimSlashes = (url: string): string => {
  let end = url.length
  while (end > 0 && url[end - 1] === '/') end--
  return url.slice(0, end)
}
