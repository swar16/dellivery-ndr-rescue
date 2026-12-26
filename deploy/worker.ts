type Env = { APP_ORIGIN: string; JOB_SECRET: string }

export default {
  async scheduled(_event: unknown, { APP_ORIGIN, JOB_SECRET }: Env) {
    if (!JOB_SECRET || !APP_ORIGIN) throw new Error('Missing scheduler settings')
    let url: URL
    try {
      url = new URL(APP_ORIGIN)
    } catch {
      throw new Error('Invalid scheduler origin')
    }
    if (url.protocol !== 'https:' || url.origin !== APP_ORIGIN) {
      throw new Error('Expected an HTTPS origin without a trailing slash')
    }
    url.pathname = '/api/jobs'
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${JOB_SECRET}` },
      redirect: 'error',
    })
    if (!response.ok) throw new Error(`Scheduled job returned HTTP ${response.status}`)
  },
}
