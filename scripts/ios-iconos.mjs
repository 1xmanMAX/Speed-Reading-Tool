#!/usr/bin/env node
/* Iconos de iOS: `tauri ios init` crea gen/apple con el icono de Tauri, no con el nuestro, y
 * `tauri icon` siempre guarda los PNG con canal alfa, que el App Store rechaza.
 *
 *   node scripts/ios-iconos.mjs                   (lo ejecuta `npm run ios:pre` antes de compilar)
 *   node scripts/ios-iconos.mjs --desde-proyecto  (lo ejecuta `npm run icon`)
 *
 * 1. Quita el canal alfa a src-tauri/icons/ios/*.png (sobre el color de fondo del icono).
 * 2. Comprueba que están todos los que pide AppIcon.appiconset y que miden lo que toca.
 * 3. Los copia a gen/apple, si existe.
 * Con --desde-proyecto recoge antes los de gen/apple: si existe, `tauri icon` escribe ahí.
 */
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

const TAURI = join(dirname(fileURLToPath(import.meta.url)), '..', 'src-tauri');
const ICONS = join(TAURI, 'icons', 'ios');
const SET = join(TAURI, 'gen', 'apple', 'Assets.xcassets', 'AppIcon.appiconset');
const FONDO = [18, 20, 24]; // el mismo que --ios-color en package.json
const NOMBRES = [
    '20x20@1x', '20x20@2x', '20x20@2x-1', '20x20@3x', '29x29@1x', '29x29@2x', '29x29@2x-1', '29x29@3x',
    '40x40@1x', '40x40@2x', '40x40@2x-1', '40x40@3x', '60x60@2x', '60x60@3x', '76x76@1x', '76x76@2x',
    '83.5x83.5@2x', '512@2x',
].map((n) => `AppIcon-${n}.png`);
const FIRMA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function trozos(png) {
    if (!png.subarray(0, 8).equals(FIRMA)) throw new Error('no es un PNG');
    const out = [];
    for (let i = 8; i < png.length;) {
        const n = png.readUInt32BE(i);
        out.push({ tipo: png.toString('latin1', i + 4, i + 8), datos: png.subarray(i + 8, i + 8 + n) });
        i += n + 12;
    }
    return out;
}

const CRC = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
});
function trozo(tipo, datos) {
    const out = Buffer.alloc(datos.length + 12);
    out.writeUInt32BE(datos.length, 0);
    out.write(tipo, 4, 'latin1');
    datos.copy(out, 8);
    let c = 0xffffffff;
    for (const b of out.subarray(4, -4)) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
    out.writeUInt32BE((c ^ 0xffffffff) >>> 0, out.length - 4);
    return out;
}

/** El PNG sin canal alfa (RGB), o null si ya no lo tiene. */
function aplanar(png) {
    const partes = trozos(png);
    const ihdr = partes[0].datos;
    const [ancho, alto] = [ihdr.readUInt32BE(0), ihdr.readUInt32BE(4)];
    const [bits, color, , , entrelazado] = ihdr.subarray(8);
    if (color !== 4 && color !== 6 && !partes.some((p) => p.tipo === 'tRNS')) return null;
    if (bits !== 8 || color !== 6 || entrelazado) throw new Error('solo se admite RGBA de 8 bits sin entrelazar');
    const raw = inflateSync(Buffer.concat(partes.filter((p) => p.tipo === 'IDAT').map((p) => p.datos)));
    const fila = ancho * 4;
    const px = Buffer.alloc(fila * alto);
    const rgb = Buffer.alloc((ancho * 3 + 1) * alto); // filtro 1 (Sub) en todas las filas
    for (let y = 0; y < alto; y++) {
        const filtro = raw[y * (fila + 1)];
        for (let x = 0; x < fila; x++) {
            const i = y * fila + x;
            const a = x >= 4 ? px[i - 4] : 0;
            const b = y ? px[i - fila] : 0;
            const c = x >= 4 && y ? px[i - fila - 4] : 0;
            let pred = [0, a, b, (a + b) >> 1][filtro];
            if (filtro === 4) {
                const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
                pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
            }
            px[i] = raw[y * (fila + 1) + 1 + x] + pred;
        }
        let o = y * (ancho * 3 + 1);
        rgb[o++] = 1;
        const antes = [0, 0, 0];
        for (let x = 0; x < ancho; x++) {
            const i = y * fila + x * 4;
            for (let k = 0; k < 3; k++) {
                const v = Math.round((px[i + k] * px[i + 3] + FONDO[k] * (255 - px[i + 3])) / 255);
                rgb[o++] = v - antes[k];
                antes[k] = v;
            }
        }
    }
    const cab = Buffer.from(ihdr);
    cab[9] = 2;
    return Buffer.concat([FIRMA, trozo('IHDR', cab), trozo('IDAT', deflateSync(rgb, { level: 9 })), trozo('IEND', Buffer.alloc(0))]);
}

const hayProyecto = existsSync(SET);
let mal = 0;
if (hayProyecto) {
    // Si una CLI nueva pide otros tamaños, mejor enterarse aquí que en App Store Connect
    for (const img of JSON.parse(readFileSync(join(SET, 'Contents.json'), 'utf8')).images) {
        if (img.filename && !NOMBRES.includes(img.filename)) { console.error(`Falta en este script: ${img.filename}`); mal++; }
    }
    if (process.argv.includes('--desde-proyecto')) {
        for (const f of readdirSync(SET)) if (NOMBRES.includes(f)) copyFileSync(join(SET, f), join(ICONS, f));
    }
}
for (const nombre of NOMBRES) {
    const ruta = join(ICONS, nombre);
    try {
        const [, lado, escala] = /-([\d.]+)(?:x[\d.]+)?@(\d)x/.exec(nombre);
        const png = readFileSync(ruta);
        const [ancho, alto] = [png.readUInt32BE(16), png.readUInt32BE(20)];
        if (ancho !== lado * escala || alto !== ancho) throw new Error(`mide ${ancho}x${alto}`);
        const plano = aplanar(png);
        if (plano) { writeFileSync(ruta, plano); console.log(`${nombre}: sin canal alfa`); }
        if (hayProyecto) copyFileSync(ruta, join(SET, nombre));
    } catch (e) { console.error(`${nombre}: ${e.message}`); mal++; }
}
if (mal) process.exit(1);
console.log(`${NOMBRES.length} iconos de iOS listos${hayProyecto ? ' y copiados a gen/apple' : ''}.`);
