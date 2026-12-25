# Ficha del App Store — Lectura Veloz

Textos listos para copiar en App Store Connect. Pasos y respuestas: [`docs/IOS.md`](../docs/IOS.md).
No nombres aquí otras plataformas móviles ni sus tiendas: Apple lo rechaza (norma 2.3.10).

## Datos de la app

| Campo | Valor |
|---|---|
| Bundle ID | `com.lecturaveloz.app` (definitivo: no se puede cambiar después de subir la primera compilación) |
| SKU | `lectura-veloz-ios` (interno, no se muestra) |
| Idioma principal | Español |
| Precio | Gratis |
| Categoría principal / secundaria | **Educación** / Libros |
| URL de política de privacidad | `https://1xmanmax.github.io/Speed-Reading-Tool/legal.html#privacidad` |
| URL de soporte | `https://github.com/1xmanMAX/Speed-Reading-Tool/issues` *(debe llevar a un contacto real: mejor una página con tu correo)* |
| Copyright | *(año y tu nombre)* |

## Nombre (máx. 30)

```
Lectura Veloz
```

## Subtítulo (máx. 30)

```
Lee rápido: PDF, EPUB y voz
```

## Texto promocional (máx. 170)

Se puede cambiar sin enviar una versión nueva.

```
Lee tus libros y documentos a tu ritmo: 10 modos de lectura, voz sincronizada con el texto y OCR en tu dispositivo. Gratis, sin anuncios, sin cuentas y sin conexión.
```

## Palabras clave (máx. 100 bytes)

Apple cuenta bytes: una tilde ocupa dos. Separadas por comas, sin espacios y sin repetir el nombre de la app.

```
leer,rapido,rsvp,bionica,audiolibro,pdf,epub,word,ocr,libros,estudio,lector,texto,teleprompter
```

## Descripción (máx. 4000)

```
Lectura Veloz te ayuda a practicar la lectura rápida y a leer con más concentración. Carga un libro, un PDF o cualquier texto y elige cómo leerlo: una palabra a la vez, en bloques, con una guía que resalta por dónde vas, en lectura biónica o escuchándolo mientras el texto se resalta.

10 MODOS DE LECTURA
• Enfoque: una palabra en el centro, con la letra de fijación marcada para que tus ojos no se muevan.
• Bloques: grupos de 1 a 8 palabras.
• Resaltado, línea y degradado: la página completa con una guía que marca el ritmo.
• Biónica: el inicio de cada palabra en negrita.
• Teleprompter, visión periférica y destello.
• Escuchar: un audiolibro de cualquier documento, con la palabra resaltada a la vez que la voz.

SE CONTROLA CON GESTOS
• Desliza arriba o abajo a la derecha para la velocidad y a la izquierda para el tamaño.
• Pellizca para agrandar el texto.
• Desliza a los lados para avanzar o retroceder con una vista previa.
• Un toque para pausar; doble toque para saltar a la frase anterior o siguiente.

TUS DOCUMENTOS
• PDF, EPUB, Word, Kindle (sin DRM), ODT, RTF, PowerPoint, Excel, Markdown, HTML y texto.
• Ábrelos desde Archivos o desde el menú de compartir de otras apps.
• Conserva las imágenes del documento.
• Reconocimiento de texto (OCR) en el propio dispositivo para PDF escaneados y fotos: endereza páginas torcidas, respeta las columnas y quita cabeceras y números de página.

VOZ
• Lee en voz alta con las voces instaladas en tu iPhone o iPad, sincronizadas con el texto.
• Opcional: voces de Microsoft Azure con tu propia clave. Solo en ese caso, el texto que se lee se envía a Microsoft para generar el audio.

PENSADA PARA LEER, NO PARA DISTRAER
• Pocos ajustes: lo importante ya viene bien configurado.
• Temas claro, oscuro, sepia y OLED; letras de alta legibilidad.
• Recuerda por dónde vas en cada libro.
• Estadísticas de velocidad y racha, test de comprensión y ejercicios de entrenamiento.

PRIVADA Y SIN CONEXIÓN
• Sin cuentas, sin anuncios y sin rastreadores.
• Tus libros y tus datos se guardan en tu dispositivo.
• Funciona sin internet.

Términos de uso: https://1xmanmax.github.io/Speed-Reading-Tool/legal.html#terminos
```

## Novedades (máx. 4000)

La primera versión no lo pide. Para las siguientes, escribe solo lo que cambia.

## Capturas

Las de esta carpeta (1080 × 1920) **no sirven**: hay que hacerlas en un iPhone y un iPad, o en el simulador (`Cmd+S`).

| Dispositivo | Tamaño en vertical | |
|---|---|---|
| iPhone con Dynamic Island, mediano (p. ej. iPhone 17) | 1206 × 2622 o 1179 × 2556 | Obligatorio |
| iPhone con Dynamic Island, grande (p. ej. iPhone 17 Pro Max) | 1320 × 2868, 1290 × 2796 o 1260 × 2736 | Recomendado |
| iPad de 13" | 2064 × 2752 o 2048 × 2732 | Obligatorio (la app admite iPad) |

De 1 a 10 por tamaño, en PNG o JPG **sin transparencia**. Orden sugerido: enfoque, guía de gestos, biónica, gesto de velocidad, texto y voz.

## Notas para el revisor (máx. 4000 bytes)

En inglés, para que la revisión sea más rápida. Pégalas en *App Review Information → Notes*.

```
Lectura Veloz is a speed-reading app (UI in Spanish). No account or login is needed and every feature is free.

How to test:
1. On the home screen, paste any text or import a document (PDF, EPUB, DOCX, TXT...) from the Files app.
2. The reader opens. Tap to play/pause. Swipe up/down on the right half to change speed, on the left half to change text size. Long-press for the quick panel (modes, voice, text).
3. In the mode menu, "Escuchar" reads aloud with the on-device system voices (AVSpeechSynthesizer) and highlights each word.
4. OCR: import a photo or a scanned PDF. It runs on the device with models bundled in the app.

Notes:
- The app works offline and has no servers, ads, analytics or tracking.
- Optional: users can enter their OWN Microsoft Azure Speech key under "Más voces: Microsoft Azure". Only then is the text being read sent to Microsoft over HTTPS to synthesize audio. We do not sell or provide keys, and no feature of the app is unlocked by purchase.
- No background modes: speech is meant to be used with the app open.
- No code is downloaded: all libraries, fonts and OCR models are inside the app bundle.
```
