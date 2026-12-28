import 'reflect-metadata'
import { createHash, randomBytes, webcrypto } from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import * as x509 from '@peculiar/x509'

const ECDSA_KEY = { name: 'ECDSA', namedCurve: 'P-256' }
const ECDSA_SIGN = { name: 'ECDSA', hash: 'SHA-256' }
const CLOCK_SKEW_MS = 5 * 60 * 1000

function argument(name, fallback) {
  const index = process.argv.indexOf(name)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}

const host = argument('--host', '')
if (!/^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(host)) {
  console.error('用法：node scripts/mobile-native-tls-fixture.mjs --host <本机私有 IPv4>')
  process.exit(2)
}
const mismatchHost = argument('--mismatch-host', '192.0.2.99')

function serialNumber() {
  return `01${randomBytes(15).toString('hex')}`
}

function fingerprint(spki) {
  return `sha256:${createHash('sha256').update(Buffer.from(spki)).digest('hex')}`
}

function normalizePem(value) {
  return value.endsWith('\n') ? value : `${value}\n`
}

async function createCa(name) {
  const keys = await webcrypto.subtle.generateKey(ECDSA_KEY, true, ['sign', 'verify'])
  const now = new Date()
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: serialNumber(),
    name,
    keys,
    notBefore: new Date(now.getTime() - CLOCK_SKEW_MS),
    notAfter: new Date(now.getTime() + 24 * 60 * 60 * 1000),
    signingAlgorithm: ECDSA_SIGN,
    extensions: [
      new x509.BasicConstraintsExtension(true, undefined, true),
      new x509.KeyUsagesExtension(
        x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign,
        true
      )
    ]
  })
  const spki = await webcrypto.subtle.exportKey('spki', keys.publicKey)
  return { keys, cert, pin: fingerprint(spki) }
}

async function createLeaf(ca, { notBefore, notAfter, sanHost }) {
  const keys = await webcrypto.subtle.generateKey(ECDSA_KEY, true, ['sign', 'verify'])
  const cert = await x509.X509CertificateGenerator.create({
    serialNumber: serialNumber(),
    subject: 'CN=FlowTask M1-06 Local Test Server',
    issuer: ca.cert.subject,
    notBefore,
    notAfter,
    signingAlgorithm: ECDSA_SIGN,
    publicKey: keys.publicKey,
    signingKey: ca.keys.privateKey,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(
        x509.KeyUsageFlags.digitalSignature | x509.KeyUsageFlags.keyEncipherment,
        true
      ),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth], false),
      new x509.SubjectAlternativeNameExtension([{ type: x509.IP, value: sanHost }], false)
    ]
  })
  const keyDer = await webcrypto.subtle.exportKey('pkcs8', keys.privateKey)
  const certificatePem = normalizePem(cert.toString('pem'))
  const caCertificatePem = normalizePem(ca.cert.toString('pem'))
  return {
    keyDer,
    cert: certificatePem,
    chain: `${certificatePem}${caCertificatePem}`
  }
}

function pem(label, der) {
  const base64 = Buffer.from(der).toString('base64').match(/.{1,64}/g).join('\n')
  return `-----BEGIN ${label}-----\n${base64}\n-----END ${label}-----\n`
}

function logRequest(label, req, res) {
  const finish = () => {
    const protocol = req.socket.getProtocol ? req.socket.getProtocol() : 'plain'
    console.log(`[fixture] ${label} ${req.method} ${req.url} -> ${res.statusCode} ${protocol}`)
  }
  res.once('finish', finish)
}

function attachTlsHttp(label, keyPem, chainPem) {
  const server = https.createServer({ key: keyPem, cert: chainPem }, (req, res) => {
    if (req.url === '/ok') {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'X-Request-Id': 'm1-06-fixture' })
      res.end('flowtask-tls-ok')
    } else if (req.url === '/redirect') {
      res.writeHead(302, { Location: `http://${host}:${plainPort}/plain` })
      res.end()
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('not-found')
    }
    logRequest(label, req, res)
  })
  server.on('upgrade', (req, socket) => {
    if (req.url !== '/ws') {
      socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n')
      return
    }
    const key = req.headers['sec-websocket-key']
    if (typeof key !== 'string' || key.length === 0) {
      socket.destroy()
      return
    }
    const accept = createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    )
    console.log(`[fixture] ${label} GET /ws -> 101`)
    socket.end()
  })
  server.on('tlsClientError', () => {
    console.log(`[fixture] ${label} TLS rejected`)
  })
  return server
}

const now = Date.now()
const caGood = await createCa('CN=FlowTask M1-06 Test CA A, O=FlowTask Test')
const caWrong = await createCa('CN=FlowTask M1-06 Test CA B, O=FlowTask Test')
const validLeaf = await createLeaf(caGood, {
  notBefore: new Date(now - CLOCK_SKEW_MS),
  notAfter: new Date(now + 24 * 60 * 60 * 1000),
  sanHost: host
})
const wrongHostLeaf = await createLeaf(caGood, {
  notBefore: new Date(now - CLOCK_SKEW_MS),
  notAfter: new Date(now + 24 * 60 * 60 * 1000),
  sanHost: mismatchHost
})
const expiredLeaf = await createLeaf(caGood, {
  notBefore: new Date(now - 2 * 24 * 60 * 60 * 1000),
  notAfter: new Date(now - 24 * 60 * 60 * 1000),
  sanHost: host
})
const wrongCaLeaf = await createLeaf(caWrong, {
  notBefore: new Date(now - CLOCK_SKEW_MS),
  notAfter: new Date(now + 24 * 60 * 60 * 1000),
  sanHost: host
})

const requestKeyPem = pem('PRIVATE KEY', validLeaf.keyDer)
const wrongHostKeyPem = pem('PRIVATE KEY', wrongHostLeaf.keyDer)
const expiredKeyPem = pem('PRIVATE KEY', expiredLeaf.keyDer)
const wrongCaKeyPem = pem('PRIVATE KEY', wrongCaLeaf.keyDer)

const plainServer = http.createServer((req, res) => {
  if (req.url === '/plain') {
    res.writeHead(200, { 'Content-Type': 'text/plain' })
    res.end('plaintext-should-never-be-used')
    logRequest('PLAIN', req, res)
  } else {
    res.writeHead(404)
    res.end()
  }
})
await new Promise((resolve) => plainServer.listen(0, '0.0.0.0', resolve))
const plainPort = plainServer.address().port

const goodServer = attachTlsHttp('GOOD', requestKeyPem, validLeaf.chain)
const wrongCaServer = attachTlsHttp('WRONG_CA', wrongCaKeyPem, wrongCaLeaf.chain)
const wrongHostServer = attachTlsHttp('WRONG_HOST', wrongHostKeyPem, wrongHostLeaf.chain)
const expiredServer = attachTlsHttp('EXPIRED', expiredKeyPem, expiredLeaf.chain)

for (const server of [goodServer, wrongCaServer, wrongHostServer, expiredServer]) {
  await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve))
}

const goodPin = caGood.pin
const wrongPin = `${goodPin.substring(0, goodPin.length - 1)}${goodPin.endsWith('0') ? '1' : '0'}`

console.log('FIXTURE_READY ' + JSON.stringify({
  host,
  mismatchHost,
  goodPort: goodServer.address().port,
  wrongCaPort: wrongCaServer.address().port,
  wrongHostPort: wrongHostServer.address().port,
  expiredPort: expiredServer.address().port,
  plainPort,
  goodPin,
  wrongPin
}))

const shutdown = () => {
  for (const server of [goodServer, wrongCaServer, wrongHostServer, expiredServer, plainServer]) {
    server.close()
  }
  setTimeout(() => process.exit(0), 200).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
