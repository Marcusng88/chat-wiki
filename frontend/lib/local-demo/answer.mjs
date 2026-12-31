const startupQuestions = {
  list: /^list my sources[.?!]?$/i,
  summarize: /^summari[sz]e my sources[.?!]?$/i,
  takeaway: /^give me the key takeaways for a random source[.?!]?$/i,
}

function openUi(intro, excerpts = []) {
  const cards = excerpts.map(({ document_id, title, quote }, index) =>
    'CitationCard(' + [index + 1, title, quote, document_id].map((item) => JSON.stringify(item)).join(', ') + ')',
  )
  return 'root = Card([' + ['TextContent(' + JSON.stringify(intro) + ')', ...cards].join(', ') + '])'
}

export function answer(question, library) {
  const ready = library.ready()
  if (!ready.length) return openUi('Add a TXT or Markdown source to start searching.')

  if (startupQuestions.list.test(question) || startupQuestions.summarize.test(question) || startupQuestions.takeaway.test(question)) {
    const random = startupQuestions.takeaway.test(question)
    const selected = random ? [ready[Math.floor(Math.random() * ready.length)]] : ready.slice(0, 12)
    const listing = startupQuestions.list.test(question)
    const excerpts = selected.map(({ id, title, summary }) => ({
      document_id: id, title, quote: listing ? 'Open source' : summary,
    }))
    const heading = listing ? 'Your local sources' : 'Key passages from your local sources'
    return openUi(heading + (!random && ready.length > selected.length ? ' · first 12' : ''), excerpts)
  }

  const excerpts = library.search(question)
  return excerpts.length
    ? openUi('Matching passages from your sources', excerpts)
    : openUi('No matching passages. Try a term from your source or add a relevant document.')
}
