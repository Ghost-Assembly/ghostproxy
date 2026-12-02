// A minimal SOCKS5 server for tests: no auth, CONNECT only. A CONNECT to port 80 is answered
// by the server itself with a fixed HTTP response; any other port is refused, so Chrome's
// HTTPS upgrade attempts fail fast and fall back to HTTP.
import net from 'node:net';

const ATYP = new Map([
    [1, 'ipv4'],
    [3, 'domain'],
    [4, 'ipv6'],
]);
const reply = code => Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]);

/**
 * Parse a CONNECT request: [5, 1, 0, atyp, addr..., portHi, portLo].
 * @param {Buffer} buf
 */
function parseRequest(buf) {
    if (buf.length < 5) return null;
    const atyp = buf[3];
    let host;
    let offset;
    if (atyp === 1) {
        if (buf.length < 10) return null;
        host = [...buf.subarray(4, 8)].join('.');
        offset = 8;
    } else if (atyp === 3) {
        const len = buf[4];
        if (buf.length < 5 + len + 2) return null;
        host = buf.subarray(5, 5 + len).toString('latin1');
        offset = 5 + len;
    } else if (atyp === 4) {
        if (buf.length < 22) return null;
        host = buf.subarray(4, 20).toString('hex');
        offset = 20;
    } else {
        return { error: true };
    }
    return {
        host,
        atyp: ATYP.get(atyp),
        port: buf.readUInt16BE(offset),
        command: buf[1],
    };
}

/** @returns {Promise<{ port: number, requests: { host: string, atyp: string, port: number }[], close(): Promise<void> }>} */
export async function startSocksServer() {
    const requests = [];
    const sockets = new Set();
    const server = net.createServer(socket => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => {});
        let stage = 'greeting';
        let buf = Buffer.alloc(0);
        socket.on('data', chunk => {
            buf = Buffer.concat([buf, chunk]);
            if (stage === 'greeting') {
                if (buf.length < 2 || buf.length < 2 + buf[1]) return;
                buf = buf.subarray(2 + buf[1]);
                socket.write(Buffer.from([5, 0]));
                stage = 'request';
            }
            if (stage === 'request') {
                const req = parseRequest(buf);
                if (req === null) return;
                if (req.error || req.command !== 1) return socket.end(reply(7));
                requests.push({ host: req.host, atyp: req.atyp, port: req.port });
                if (req.port !== 80) return socket.end(reply(5));
                socket.write(reply(0));
                buf = Buffer.alloc(0);
                stage = 'http';
            }
            if (stage === 'http' && buf.includes('\r\n\r\n')) {
                const body = 'via-proxy';
                socket.end(
                    `HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`,
                );
                stage = 'done';
            }
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = /** @type {net.AddressInfo} */ (server.address());
    return {
        port,
        requests,
        close: () =>
            new Promise(resolve => {
                for (const s of sockets) s.destroy();
                server.close(() => resolve());
            }),
    };
}
