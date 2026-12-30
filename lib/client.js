const STATUS_HINTS = {
  401: ' - check the API token',
  403: ' - the API token is missing a permission',
};

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export class StrapiClient {
  constructor({ url, token, name }) {
    const parsed = new URL(String(url).trim());
    if (!/^https?:$/.test(parsed.protocol)) {
      throw new Error(`${name}: the URL must start with http:// or https://`);
    }
    this.base = (parsed.origin + parsed.pathname).replace(/\/+$/, '').replace(/\/(admin|api)$/, '');
    this.token = String(token || '').trim();
    this.name = name;
    if (!this.token) throw new Error(`${name}: an API token is required`);
  }

  async request(method, path, body) {
    let res;
    try {
      res = await fetch(`${this.base}/api${path}`, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new Error(
        `${this.name}: cannot reach ${this.base} (${e.cause?.code || e.cause?.message || e.message})`,
        { cause: e },
      );
    }
    const text = await res.text();
    const json = parseJson(text);
    if (!res.ok) {
      const hint = STATUS_HINTS[res.status] || '';
      throw new Error(
        `${this.name}: ${json?.error?.message || res.statusText} (${res.status})${hint}`,
      );
    }
    if (text && json === null) {
      throw new Error(`${this.name}: the reply was not JSON. Is this a Strapi URL?`);
    }
    return json;
  }

  async contentTypes() {
    return (await this.request('GET', '/content-type-builder/content-types')).data;
  }
  async components() {
    return (await this.request('GET', '/content-type-builder/components')).data;
  }

  async list(plural, status) {
    const entries = [];
    for (let page = 1; ; page++) {
      const query = new URLSearchParams({
        populate: '*',
        sort: 'documentId',
        'pagination[page]': page,
        'pagination[pageSize]': 100,
      });
      if (status) query.set('status', status);
      const { data, meta } = await this.request('GET', `/${plural}?${query}`);
      entries.push(...data);
      if (page >= (meta?.pagination?.pageCount ?? 1)) return entries;
    }
  }
  create(plural, data) {
    return this.request('POST', `/${plural}`, { data });
  }
  update(plural, id, data) {
    return this.request('PUT', `/${plural}/${encodeURIComponent(id)}`, { data });
  }
  remove(plural, id) {
    return this.request('DELETE', `/${plural}/${encodeURIComponent(id)}`);
  }
}
