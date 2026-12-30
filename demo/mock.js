import http from 'node:http';
import { randomBytes } from 'node:crypto';
const id = () => randomBytes(12).toString('hex');
const schema = [
  {
    uid: 'api::article.article',
    schema: {
      kind: 'collectionType',
      displayName: 'Article',
      singularName: 'article',
      pluralName: 'articles',
      draftAndPublish: true,
      attributes: {
        title: { type: 'string', required: true },
        slug: { type: 'uid' },
        body: { type: 'richtext' },
        readingTime: { type: 'integer' },
        cover: { type: 'media' },
        seo: { type: 'component', component: 'shared.seo' },
      },
    },
  },
  {
    uid: 'api::faq.faq',
    schema: {
      kind: 'collectionType',
      displayName: 'FAQ',
      singularName: 'faq',
      pluralName: 'faqs',
      draftAndPublish: false,
      attributes: { question: { type: 'string', unique: true }, answer: { type: 'text' } },
    },
  },
];
const components = [
  {
    uid: 'shared.seo',
    schema: { attributes: { metaTitle: { type: 'string' }, metaDescription: { type: 'text' } } },
  },
];

export async function startMock(seed) {
  const db = Object.fromEntries(
    Object.entries(seed).map(([k, list]) => [
      k,
      list.map(({ _draft, ...e }) => {
        const pub = { documentId: id(), ...e };
        return { published: pub, draft: { ...pub, ..._draft } };
      }),
    ]),
  );
  const server = http.createServer(async (req, res) => {
    const send = (code, body) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    const err = (code, message) => send(code, { data: null, error: { status: code, message } });
    if (req.headers.authorization !== 'Bearer demo') {
      return err(401, 'Missing or invalid credentials');
    }
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/api/content-type-builder/content-types') {
      return send(200, { data: schema });
    }
    if (u.pathname === '/api/content-type-builder/components') {
      return send(200, { data: components });
    }
    const [, , plural, docId] = u.pathname.split('/');
    const rows = db[plural],
      type = schema.find((s) => s.schema.pluralName === plural);
    if (!rows) return err(404, 'Not Found');
    if (req.method === 'GET') {
      const size = Math.min(100, +u.searchParams.get('pagination[pageSize]') || 25),
        page = +u.searchParams.get('pagination[page]') || 1;
      const all = rows
        .map((r) => r[u.searchParams.get('status') || 'published'])
        .sort((a, b) => (a.documentId < b.documentId ? -1 : 1));
      return send(200, {
        data: all.slice((page - 1) * size, page * size),
        meta: {
          pagination: {
            page,
            pageSize: size,
            pageCount: Math.ceil(all.length / size) || 1,
            total: all.length,
          },
        },
      });
    }
    let raw = '';
    for await (const c of req) raw += c;
    const data = raw ? JSON.parse(raw).data : {};
    const bad = Object.keys(data).find((k) => !(k in type.schema.attributes));
    if (bad) return err(400, `Invalid key ${bad}`);
    if (req.method === 'POST') {
      const e = {
        documentId: id(),
        ...Object.fromEntries(Object.keys(type.schema.attributes).map((k) => [k, null])),
        ...data,
      };
      rows.push({ published: e, draft: { ...e } });
      return send(201, { data: e });
    }
    const i = rows.findIndex((r) => r.published.documentId === docId);
    if (i < 0) return err(404, 'Not Found');
    if (req.method === 'DELETE') {
      rows.splice(i, 1);
      return send(204);
    }
    const next = { ...rows[i].draft, ...data };
    rows[i] = { published: next, draft: { ...next } };
    send(200, { data: next });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { server, url: `http://127.0.0.1:${server.address().port}`, token: 'demo', db };
}

const a = (title, slug, body, readingTime, seo = null, cover = null) => ({
  title,
  slug,
  body,
  readingTime,
  seo,
  cover,
});
export async function startDemo() {
  const source = await startMock({
    articles: [
      a(
        'Spring opening hours',
        'opening-hours',
        'We are open every day.\n\nMonday to Friday: 8:00 - 19:00\nSaturday: 9:00 - 17:00\nSunday: closed',
        1,
        { metaTitle: 'Opening hours', metaDescription: 'When we are open this spring' },
      ),
      a(
        'How to prepare for your first visit',
        'first-visit',
        'Bring your ID and a list of the medicines you take.\n\nPlease arrive ten minutes early.',
        2,
      ),
      a('Meet the new team', 'new-team', 'Three new people joined us this month.', 3, null, {
        id: 1,
        documentId: id(),
        name: 'team.jpg',
      }),
      a('Parking and public transport', 'parking', 'Parking is free for two hours.', 1),
      a('Our privacy promise', 'privacy', 'We never sell your data.', 1),
    ],
    faqs: [
      { question: 'Do I need an appointment?', answer: 'Yes. You can book online or by phone.' },
      { question: 'Can I pay by card?', answer: 'Yes, all major cards.' },
    ],
  });
  const target = await startMock({
    articles: [
      a(
        'Winter opening hours',
        'opening-hours',
        'We are open every day.\n\nMonday to Friday: 9:00 - 17:00\nSaturday: closed\nSunday: closed',
        1,
        { metaTitle: 'Opening hours', metaDescription: 'When we are open' },
      ),
      {
        ...a('Parking', 'parking', 'Parking is free for one hour.', 1),
        _draft: { body: 'Parking is free for one hour. NEW GARAGE (not announced yet)' },
      },
      a('Our privacy promise', 'privacy', 'We never sell your data.', 1),
      a('Christmas greetings', 'christmas', 'See you next year.', 1),
    ],
    faqs: [{ question: 'Do I need an appointment?', answer: 'Yes. Please call us.' }],
  });
  return { source, target };
}
