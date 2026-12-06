// The host parses URLs. The independent policy sees only standard WHATWG URL components.
console.log(
  JSON.stringify(
    JSON.parse(process.argv[2]).map((raw) => {
      try {
        const { protocol, username, password, pathname, search, hash, origin } = new URL(raw)
        return { protocol, username, password, pathname, search, hash, origin }
      } catch {
        return null
      }
    }),
  ),
)
