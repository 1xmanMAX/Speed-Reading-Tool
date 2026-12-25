# Lectura Veloz en iPhone y iPad

Cómo instalar la app en tu iPhone, compilarla en GitHub y publicarla en el App Store, según los
requisitos de Apple consultados el 25-dic-2026.

Textos de la ficha: [`store/ficha-ios.md`](../store/ficha-ios.md).

> La compilación de iOS se comprueba en el workflow `ios.yml`. Antes de publicar, prueba la app en un
> iPhone y un iPad reales.

---

## 1. ¿Qué camino me conviene?

| Camino | Necesitas | Límites |
|---|---|---|
| **Web en la pantalla de inicio** (sección 2) | Solo el iPhone | Sin «Abrir en» desde otras apps ni hojas nativas |
| **Tu iPhone, con Apple ID gratuito** (sección 3) | Mac + Xcode | Caduca a los **7 días** y hay que reinstalar; hasta 3 dispositivos, 3 apps por dispositivo y 10 App ID |
| **TestFlight** (secciones 4 y 5) | Apple Developer Program, **99 USD/año** | Cada compilación dura 90 días; 100 testers internos y 10 000 externos |
| **App Store** (sección 5) | Lo mismo | Revisión de Apple |

La app pide **iOS 16.4 o posterior**.

---

## 2. Sin Mac: la versión web
1. Abre en **Safari** `https://1xmanmax.github.io/Speed-Reading-Tool/` (requiere GitHub Pages activado).
2. Toca **Compartir** → **Añadir a pantalla de inicio**. En algunas disposiciones de Safari, *Compartir* está dentro del menú de la página.
3. Deja activado **Abrir como app web** y toca **Añadir**.

Los libros de esa app web se guardan aparte de los de Safari: impórtalos ya desde el icono. Safari borra los datos de las webs que no visitas en 7 días de uso; las añadidas a la pantalla de inicio están exentas.

---

## 3. Instalarla en tu iPhone

### 3.1 Preparar el Mac (una vez)
- **Xcode** completo, no solo las *Command Line Tools*. Ábrelo una vez para que termine de instalarse.
- Node 20+, [Rust](https://rustup.rs) y [Homebrew](https://brew.sh). Después:

```bash
rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
brew install cocoapods
```

### 3.2 Generar el proyecto
```bash
npm ci
npm run ios:init     # crea src-tauri/gen/apple (no se guarda en git)
```

### 3.3 Equipo de firma
1. En Xcode, *Settings → Accounts*: añade tu Apple ID (gratuito o de pago).
2. Abre el proyecto con `npm run ios:dev -- --open`.
3. Elige el *target* de iOS → *Signing & Capabilities* → *Automatically manage signing* y tu **Team**.

`ios:init` vuelve a generar el proyecto y se pierde esa elección. Para no repetirla, usa tu Team ID: `export APPLE_DEVELOPMENT_TEAM=XXXXXXXXXX`.

Si Xcode dice que `com.lecturaveloz.app` no está disponible, es que ya lo registró otro equipo. Usa otro identificador **solo para tus pruebas**, sin subirlo a git.

### 3.4 Instalar
1. Conecta el iPhone y acepta *Confiar en este ordenador*.
2. En el iPhone, activa *Ajustes → Privacidad y seguridad → Modo de desarrollador* y reinícialo.
3. Ejecuta `npm run ios:dev` y elige tu iPhone, o pulsa ▶ en Xcode.
4. Con Apple ID gratuito, si iOS no deja abrirla: *Ajustes → General → VPN y gestión de dispositivos* → confía en tu certificado.

`ios:dev` es para desarrollar y puede depender del Mac. Para una versión que funcione sola:

```bash
npm run ios:build -- --export-method debugging
```

El `.ipa` queda en `src-tauri/gen/apple/build/`. Instálalo desde Xcode, en *Window → Devices and Simulators*.

---

## 4. Compilación en GitHub (`.github/workflows/ios.yml`)

| Situación | Qué hace |
|---|---|
| **Sin secretos** | Compila para el **simulador**, sin firma. La abre en un iPhone y un iPad simulados, prueba un enlace y un documento, y guarda capturas, registros y la `.app`; ese resultado **no se instala en un iPhone**. |
| **Con los cuatro secretos**, a mano (*Run workflow*) o con una etiqueta `v*` | Además genera la **IPA firmada** y la **sube a TestFlight**. |

Se compila con **Xcode 26**: con el SDK de iOS 27 la app perdería los enlaces `lecturaveloz://` que la arrancan, hasta que se actualice `tao` (parte de Tauri).

Secretos, en *Settings → Secrets and variables → Actions*:

| Secreto | De dónde sale |
|---|---|
| `APPLE_API_ISSUER` | App Store Connect → *Users and Access → Integrations*: el *Issuer ID* |
| `APPLE_API_KEY` | El *Key ID* de una clave nueva con acceso **Admin** (lo pide la firma automática de Tauri) |
| `APPLE_API_KEY_P8_BASE64` | El archivo `.p8` de esa clave: `base64 -i AuthKey_XXXX.p8` |
| `APPLE_DEVELOPMENT_TEAM` | El *Team ID*, en [developer.apple.com/account](https://developer.apple.com/account) → *Membership details* |

El `.p8` **solo se descarga una vez** y da acceso completo a tu cuenta. Guárdalo fuera del repositorio y revoca la clave si se filtra.

---

## 5. Publicar en App Store Connect

### 5.1 Requisitos vigentes
- Compilar con **Xcode 26 o posterior y el SDK de iOS 26** (desde el 28-abr-2026). Apple suele subirlo cada primavera: mira [Upcoming Requirements](https://developer.apple.com/news/upcoming-requirements/).
- El Mac necesita macOS Sequoia 15.6 para los primeros Xcode 26, y macOS Tahoe 26.6 para Xcode 27.3.

### 5.2 Pasos
1. Inscríbete en el [Apple Developer Program](https://developer.apple.com/programs/). Con una cuenta individual, el App Store muestra tu nombre legal como vendedor.
2. En *Certificates, Identifiers & Profiles*, registra el App ID `com.lecturaveloz.app`.
3. En App Store Connect: *Apps → + → New App*, con los datos de `store/ficha-ios.md`.
4. Declara tu **estado de comerciante** (*trader*) de la UE. Se pide aunque no distribuyas allí.
   - **Gratis y como afición:** lo habitual es *no comerciante*, pero la valoración es tuya.
   - **Si cobras o es tu actividad profesional:** *comerciante*. Se publican tu dirección (o apartado postal), teléfono y correo en la ficha de la UE.
5. Sube la compilación: el workflow lo hace solo con los secretos (sección 4). A mano, la IPA con la app **Transporter**, o desde Xcode: *Product → Archive → Distribute App*.
6. Pruébala en **TestFlight**. Los testers externos necesitan una revisión previa de la primera compilación.
7. Rellena privacidad, edad, capturas y notas para el revisor, elige la compilación y pulsa *Submit for Review*.

### 5.3 Respuestas

| Apartado | Respuesta |
|---|---|
| **Política de privacidad** | La URL de `store/ficha-ios.md`. También está dentro de la app, en *Ajustes*. |
| **Privacidad de la app** | **No se recopilan datos** (ver 5.4) |
| **Clasificación por edades** | Todo «No» o «Ninguno»: sin contenido de usuarios publicado, chat, navegador web libre, compras, publicidad ni apuestas → debería salir **4+**. Las categorías de hoy son 4+, 9+, 13+, 16+ y 18+. |
| **Edad mínima** | La política dice que la app no se dirige a menores de 13. Para ser coherente, usa *Override to Higher Age Rating* → **13+**. No marques *Made for Kids*: no se puede deshacer. |
| **Cifrado** | Solo HTTPS del sistema: normalmente exento. Confírmalo en el cuestionario de App Store Connect. |
| **Derechos de contenido** | La app no trae libros; el usuario abre los suyos. Sí incluye fuentes, librerías y modelos con licencia (`web/legal.html#licencias`). |
| **Inicio de sesión** | No hace falta cuenta |
| **Capturas** | Una de iPhone mediano con Dynamic Island y una de iPad de 13" como mínimo; tamaños en la ficha |

### 5.4 Privacidad: las voces de Azure
Lo único que sale del dispositivo es el texto que se lee en voz alta, y solo si el usuario activa Azure con **su propia clave**.

- Para Apple, «recopilar» es enviar datos de forma que tú o tus socios podáis acceder a ellos **más tiempo del necesario** para atender la petición.
- Microsoft indica que **no conserva** el texto de la síntesis en tiempo real. Por eso la respuesta es «no se recopilan datos». Google Play usa otra definición y allí se responde distinto (`docs/PLAY-STORE.md`, 3.1).
- La norma 5.1.2(i) pide **avisar con claridad y obtener permiso** antes de compartir datos personales con terceros. El aviso debe estar junto al campo de la clave, no solo en la política. Compruébalo antes de enviar.

### 5.5 Notas para el revisor y motivos de rechazo
El texto para el revisor está en `store/ficha-ios.md`. Revisa además:
- **Otras plataformas (2.3.10):** ni la app ni la ficha deben nombrar otras plataformas móviles sin necesidad. `web/legal.html` cita Android y PixPin porque la política es común. El riesgo parece bajo; si Apple lo señala, haz una versión de la página solo para iOS.
- **Funcionalidad mínima (4.2):** Apple rechaza las webs empaquetadas. En las notas conviene destacar lo que funciona en el dispositivo: OCR, voz del sistema, documentos y uso sin conexión.
- **App completa (2.1):** sin fallos ni enlaces rotos. Prueba también a importar con *Hacer foto*.

### 5.6 Licencia del OCR
Los modelos Indra (OpenRAIL-M modificada) ponen condiciones de uso que deben llegar al usuario. El App Store aplica por defecto el contrato estándar de Apple, que no las incluye. Están en `web/legal.html#terminos`, enlazado en la app y en la descripción. Si quieres más seguridad, añade un contrato propio en *App Information → License Agreement*. Antes de cobrar, lee `docs/PLAY-STORE.md`, 5.4.

---

## 6. Diferencias con Android

| Función | En iPhone y iPad |
|---|---|
| **PixPin** | No existe. «En PixPin» pasa a ser **«Ver original»**, que abre el documento con la vista previa del sistema o la hoja de compartir. |
| **Voz en segundo plano** | No: la voz es para usar la app abierta. |
| **Ventana flotante** | No en la app. |
| **Voces** | Las del sistema. Para mejorar la calidad, descarga voces en los ajustes de *Accesibilidad* del iPhone. |
| **Abrir documentos** | Desde *Archivos* o con *Compartir / Abrir en*. La app trabaja con una copia. |
| **Vibración** | Solo en iPhone; los iPad no tienen motor háptico. |

---

## 7. Cada versión nueva
1. Sube la versión en `package.json`, `src-tauri/tauri.conf.json` y `src-tauri/Cargo.toml`, igual que en Android.
2. Cada compilación que subas necesita un **número distinto**. Para repetir una versión: `npm run ios:build -- --export-method app-store-connect --build-number 2`.
3. Súbela, pruébala en TestFlight, escribe las novedades y envíala a revisión.

---

## 8. Fuentes (consultadas el 25-dic-2026)
- [Próximos requisitos (Xcode, SDK, comerciante)](https://developer.apple.com/news/upcoming-requirements/) · [Versiones de Xcode y macOS](https://developer.apple.com/support/xcode/)
- [Cuenta gratuita y de pago](https://developer.apple.com/support/compare-memberships/) · [Apple Developer Program](https://developer.apple.com/programs/) · [TestFlight](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview)
- [Tamaños de capturas](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications) · [Límites de nombre y subtítulo](https://developer.apple.com/help/app-store-connect/reference/app-information/app-information) · [Palabras clave, texto promocional y notas](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information)
- [Categorías de edad](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions) · [Fijar la clasificación](https://developer.apple.com/help/app-store-connect/manage-app-information/set-an-app-age-rating)
- [Comerciante en la UE](https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements) · [Cifrado y exportación](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance)
- [Normas de revisión](https://developer.apple.com/app-store/review/guidelines/) · [Detalles de privacidad](https://developer.apple.com/app-store/app-privacy-details/) · [Datos de texto a voz en Azure](https://learn.microsoft.com/en-us/azure/ai-foundry/responsible-ai/speech-service/text-to-speech/data-privacy-security)
- [Requisitos de Tauri](https://v2.tauri.app/start/prerequisites/) · [Firma de iOS con Tauri](https://v2.tauri.app/distribute/sign/ios/)
- [Webs como app en el iPhone](https://support.apple.com/guide/iphone/iphea86e5236/ios) · [Borrado a los 7 días en Safari](https://webkit.org/tracking-prevention/)
