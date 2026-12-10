/**
 * A VRM model's own usage terms, from its meta block. VRM 1.0 says it with
 * booleans (`allowExcessivelySexualUsage`, `allowRedistribution`); VRM 0.x
 * with words (`sexualUssageName` — spelt like that in the spec — "Allow" or
 * "Disallow", and `licenseName`).
 */

export interface ModelTerms {
  title: string
  author: string
  /** Sexual use: allowed, not allowed, or the model doesn't say. */
  sexual: 'yes' | 'no' | 'unknown'
  /** Handing the file on to others. */
  redistribute: 'yes' | 'no' | 'unknown'
  /** A link to the licence, when the model gives one. */
  url: string
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function modelTerms(meta: Record<string, unknown> | null | undefined): ModelTerms {
  if (!meta)
    return { title: '', author: '', sexual: 'unknown', redistribute: 'unknown', url: '' }
  if (meta.metaVersion === '1') {
    const authors = Array.isArray(meta.authors) ? meta.authors.map(str).filter(Boolean) : []
    const yn = (v: unknown) => (v === true ? 'yes' : v === false ? 'no' : 'unknown') as ModelTerms['sexual']
    return {
      title: str(meta.name),
      author: authors.join(', '),
      sexual: yn(meta.allowExcessivelySexualUsage),
      redistribute: yn(meta.allowRedistribution),
      url: str(meta.otherLicenseUrl) || str(meta.licenseUrl),
    }
  }
  const sexualName = str(meta.sexualUssageName ?? meta.sexualUsageName).toLowerCase()
  const lic = str(meta.licenseName)
  return {
    title: str(meta.title),
    author: str(meta.author),
    sexual: sexualName === 'allow' ? 'yes' : sexualName === 'disallow' ? 'no' : 'unknown',
    redistribute: lic === 'Redistribution_Prohibited' ? 'no' : /^CC/.test(lic) ? 'yes' : 'unknown',
    url: str(meta.otherLicenseUrl),
  }
}

/** One line for the page when the terms say no to what she's for, or null when there's nothing to say. */
export function termsNotice(t: ModelTerms): string | null {
  if (t.sexual !== 'no')
    return null
  const who = t.author ? ` by ${t.author}` : ''
  return `This model${who} says sexual use isn't allowed (its VRM licence). It still works here; it's your call.`
}
