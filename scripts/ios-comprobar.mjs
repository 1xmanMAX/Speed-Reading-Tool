#!/usr/bin/env node
/* Revisa una .app de iOS ya compilada (solo en macOS: usa plutil y nm).
 *
 *   node scripts/ios-comprobar.mjs "ruta/Lectura Veloz.app"
 *
 * gen/apple se genera cada vez, así que esto confirma que lo nuestro ha llegado a la .app:
 * Info.ios.plist, el esquema lecturaveloz:// una sola vez, el manifiesto de privacidad y el icono.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const app = process.argv[2];
if (!app || !existsSync(app)) { console.error('Uso: node scripts/ios-comprobar.mjs <ruta.app>'); process.exit(2); }
const plist = (f) => JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', f], { encoding: 'utf8' }));

let mal = 0;
const check = (que, ok, detalle = '') => {
    console.log(`${ok ? 'ok   ' : 'FALLO'} ${que}${ok || detalle === '' ? '' : `: ${detalle}`}`);
    if (!ok) mal++;
};

const info = plist(join(app, 'Info.plist'));
const esquemas = (info.CFBundleURLTypes || []).flatMap((t) => t.CFBundleURLSchemes || []);
check('esquema lecturaveloz:// una sola vez', esquemas.join() === 'lecturaveloz', JSON.stringify(esquemas));
check('iOS mínimo 16.4', info.MinimumOSVersion === '16.4', info.MinimumOSVersion);
check('iPhone y iPad', [1, 2].every((f) => (info.UIDeviceFamily || []).map(Number).includes(f)), JSON.stringify(info.UIDeviceFamily));
check('idioma es', info.CFBundleDevelopmentRegion === 'es', info.CFBundleDevelopmentRegion);
check('tipos de documento', (info.CFBundleDocumentTypes || []).length > 0 && (info.UTImportedTypeDeclarations || []).length > 0);
check('documentos copiados al buzón', info.LSSupportsOpeningDocumentsInPlace === false);
check('sin cifrado que declarar', info.ITSAppUsesNonExemptEncryption === false);
for (const k of ['NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription', 'NSPhotoLibraryAddUsageDescription']) check(k, !!info[k]);
check('sin audio en segundo plano', !info.UIBackgroundModes, JSON.stringify(info.UIBackgroundModes));
check('icono', existsSync(join(app, 'Assets.car')) && !!info.CFBundleIcons);

const ruta = join(app, 'PrivacyInfo.xcprivacy');
check('PrivacyInfo.xcprivacy en la raíz', existsSync(ruta));
if (existsSync(ruta)) {
    const p = plist(ruta);
    check('sin rastreo', p.NSPrivacyTracking === false);
    // API con «motivo obligatorio» que enlaza el binario y no declara el manifiesto. Solo avisa:
    // nm no distingue si el código se llega a usar.
    const declaradas = (p.NSPrivacyAccessedAPITypes || []).map((t) => t.NSPrivacyAccessedAPIType);
    const simbolos = new Set();
    for (const f of readdirSync(app, { withFileTypes: true })) {
        if (!f.isFile() || (f.name.includes('.') && !f.name.endsWith('.dylib'))) continue;
        try {
            const out = execFileSync('nm', ['-u', join(app, f.name)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 });
            for (const s of out.split(/\s+/)) simbolos.add(s);
        } catch (e) { /* no es un binario */ }
    }
    const API = {
        FileTimestamp: ['_stat', '_fstat', '_lstat', '_fstatat', '_getattrlist', '_getattrlistbulk', '_fgetattrlist'],
        SystemBootTime: ['_mach_absolute_time'],
        DiskSpace: ['_statfs', '_fstatfs', '_statvfs', '_fstatvfs'],
        UserDefaults: ['_OBJC_CLASS_$_NSUserDefaults'],
    };
    console.log(`     símbolos importados: ${simbolos.size}`);
    for (const [cat, lista] of Object.entries(API)) {
        const usa = lista.filter((s) => simbolos.has(s));
        if (usa.length && !declaradas.includes(`NSPrivacyAccessedAPICategory${cat}`)) {
            console.log(`::warning::PrivacyInfo.xcprivacy no declara ${cat} y el binario enlaza ${usa.join(', ')}.`);
        }
    }
}
process.exit(mal ? 1 : 0);
