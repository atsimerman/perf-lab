const escapeRegExp = (s: string): string => s.replace(/[.+^${}()|[\]\\]/g, "\\$&")

/** `**` matches anything (including `/`), `*` one path segment, `?` one character. */
export const globToRegExp = (pattern: string): RegExp => {
  let source = ""
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i] ?? ""
    if (char === "*" && pattern[i + 1] === "*") {
      source += ".*"
      i++
    } else if (char === "*") {
      source += "[^/]*"
    } else if (char === "?") {
      source += "[^/]"
    } else {
      source += escapeRegExp(char)
    }
  }
  return new RegExp(`^${source}$`)
}

/**
 * Patterns containing `://` match the full URL; all others match the URL's pathname,
 * so one budget applies to staging and production alike.
 */
export const matchesUrl = (pattern: string, url: string): boolean => {
  const target = pattern.includes("://") ? url : (URL.parse(url)?.pathname ?? url)
  return globToRegExp(pattern).test(target)
}

/** Key used to line up URLs of two runs that may target different hosts. */
export const urlKey = (url: string): string => {
  const parsed = URL.parse(url)
  return parsed ? `${parsed.pathname}${parsed.search}` : url
}
