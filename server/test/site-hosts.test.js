import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import express from 'express';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Exercise the existing Instagram handler without booting the database/server.
const indexSource = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const instagramRoute = indexSource.slice(indexSource.indexOf('app.get(/^\\/ig'), indexSource.indexOf('// En producción servimos'));
import { LEGAL_ROUTES, siteHosts } from '../src/site-hosts.js';

const config = { LANDING_URL: 'https://cuadrate.cloud', APP_URL: 'https://app.cuadrate.cloud' };

function request(url, { host = 'cuadrate.cloud', method = 'GET', headers = {}, env = config } = {}) {
  const app = express();
  app.set('trust proxy', true);
  app.use(siteHosts(env));
  runInNewContext(instagramRoute, { app: { get: (pattern, handler) => app.get(new RegExp(pattern.source, pattern.flags), handler) } });
  // A terminal handler isolates routing policy from the build and database.
  app.use((_req, res) => res.status(200).send('served'));
  return new Promise((resolve, reject) => {
    const req = Readable.from([]);
    Object.assign(req, { method, url, headers: { host, ...headers }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {},
      setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
      getHeader(name) { return this.headers[name.toLowerCase()]; },
      removeHeader(name) { delete this.headers[name.toLowerCase()]; },
      end() { resolve({ status: this.statusCode, location: this.getHeader('Location') }); },
    });
    app.handle(req, res, reject);
  });
}

async function unchanged(url, options) {
  assert.deepEqual(await request(url, options), { status: 200, location: undefined }, url);
}

async function redirect(url, location, options) {
  const response = await request(url, options);
  assert.deepEqual(response, { status: 301, location }, url);
  assert.ok([new URL(config.APP_URL).origin, new URL(config.LANDING_URL).origin].includes(new URL(response.location).origin));
}

test('landing pages and static files continue to their handlers', async () => {
  for (const url of ['/', '/precios', '/precios?plan=pro', '/assets/x.js', '/fonts/font.woff2', '/favicon.ico', '/logo.png', '/logo.svg', '/site.webmanifest', '/robots.txt', '/sitemap.xml']) {
    await unchanged(url);
  }
});

test('public legal routes are served without redirects on both hosts', async () => {
  for (const host of ['cuadrate.cloud', 'app.cuadrate.cloud']) {
    for (const url of LEGAL_ROUTES) {
      await unchanged(url, { host });
      await unchanged(url + '?version=1', { host });
    }
  }
});

test('legal routes match exactly on the landing host', async () => {
  for (const url of LEGAL_ROUTES) {
    await redirect(url + '/x', config.APP_URL + url + '/x');
    await redirect(url + '/', config.APP_URL + url + '/');
  }
});

test('application routes preserve path and query on the application origin', async () => {
  for (const url of ['/login?next=%2Fplataforma', '/registro', '/plataforma', '/f/abc', '/publico/factura/abc', '/seguimiento/abc', '/ayuda', '/terminos/x']) {
    await redirect(url, config.APP_URL + url);
  }
});

test('www canonicalization precedes application and static route decisions', async () => {
  for (const url of ['/', '/login', '/login?next=%2Fplataforma', '/assets/x.js']) {
    await redirect(url, config.LANDING_URL + url, { host: 'www.cuadrate.cloud' });
  }
});

test('API routes bypass redirects on both landing hosts', async () => {
  for (const host of ['cuadrate.cloud', 'www.cuadrate.cloud']) {
    for (const url of ['/api/public/plans', '/api/public/reviews', '/api/health', '/api', '/api/missing']) await unchanged(url, { host });
  }
});

test('application and unknown hosts are unaffected, including forwarded host spoofing', async () => {
  for (const host of ['app.cuadrate.cloud', 'evil.example']) {
    for (const url of ['/', '/login', '/plataforma']) await unchanged(url, { host, headers: { 'x-forwarded-host': 'cuadrate.cloud' } });
  }
  await redirect('/login', config.APP_URL + '/login', { host: 'CUADRATE.CLOUD:443', headers: { 'x-forwarded-host': 'evil.example' } });
});

test('both URLs are required to activate domain routing', async () => {
  for (const env of [{}, { APP_URL: config.APP_URL }, { LANDING_URL: config.LANDING_URL }]) {
    for (const host of ['cuadrate.cloud', 'www.cuadrate.cloud']) {
      for (const url of ['/', '/login', '/plataforma']) await unchanged(url, { host, env });
    }
  }
});

test('only GET and HEAD redirect', async () => {
  await redirect('/login?next=%2Fplataforma', config.APP_URL + '/login?next=%2Fplataforma', { method: 'HEAD' });
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    for (const host of ['cuadrate.cloud', 'www.cuadrate.cloud']) await unchanged('/login', { method, host });
  }
});

test('destinations use configured origins even with hostile paths and URL configuration suffixes', async () => {
  const env = { LANDING_URL: config.LANDING_URL + '/ignored?x=1', APP_URL: config.APP_URL + '/ignored?x=1' };
  for (const url of ['/login?next=https://evil.example', '//evil.example/login', '/\\evil.example/login']) {
    await redirect(url, config.APP_URL + url, { env });
    await redirect(url, config.LANDING_URL + url, { env, host: 'www.cuadrate.cloud' });
  }
});

test('request targets without a leading slash are rejected', async () => {
  assert.deepEqual(await request('https://evil.example/login'), { status: 400, location: undefined });
});

test('Instagram shortcut reaches the existing 302 handler only for the exact landing path', async () => {
  assert.ok(instagramRoute.startsWith('app.get('));
  for (const url of ['/ig', '/ig?ref=profile']) {
    assert.deepEqual(await request(url), { status: 302, location: '/?utm_source=instagram&utm_medium=social&utm_campaign=perfil&utm_content=bio' });
  }
  await redirect('/ig/x', config.APP_URL + '/ig/x');
  await redirect('/ig/', config.APP_URL + '/ig/');
});
