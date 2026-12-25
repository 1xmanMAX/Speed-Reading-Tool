#!/usr/bin/env bash
# Prueba de humo en el simulador (macOS con Xcode). La usa .github/workflows/ios.yml.
#
#   scripts/ios-simulador.sh "ruta/Lectura Veloz.app" iPhone|iPad carpeta-de-salida
#
# Arranca la app, le abre un enlace lecturaveloz:// (con la app abierta y cerrada) y le deja un
# documento en el buzón, como hace «Abrir en». Falla si el proceso muere, si pierde un enlace o si no recoge el
# documento. Guarda capturas y registros.
set -euo pipefail

APP="$1"; TIPO="$2"; SALIDA="$3"
ID=com.lecturaveloz.app
mkdir -p "$SALIDA"; SALIDA="$(cd "$SALIDA" && pwd)"
REG="$SALIDA/$TIPO"

# El simulador de ese tipo con el iOS más nuevo
UDID=$(xcrun simctl list devices available -j | TIPO="$TIPO" node -e '
  const { devices } = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const num = (r) => { const [a, b = 0, c = 0] = r.split("iOS-")[1].split("-").map(Number); return a * 1e6 + b * 1e3 + c; };
  const d = Object.keys(devices).filter((r) => r.includes(".iOS-")).sort((a, b) => num(b) - num(a))
    .flatMap((r) => devices[r].map((x) => ({ ...x, r }))).find((x) => x.name.startsWith(process.env.TIPO));
  if (d) { console.error(`${d.name} · ${d.r.split(".").pop()}`); console.log(d.udid); }')
[ -n "$UDID" ] || { echo "::error::No hay ningún simulador de $TIPO."; exit 1; }

LOG_PID=
terminar() {
  local codigo=$?
  [ "$codigo" = 0 ] || xcrun simctl io "$UDID" screenshot "$REG-fallo.png" >/dev/null 2>&1 || true
  [ -z "$LOG_PID" ] || kill "$LOG_PID" 2>/dev/null || true
  # Informes de cierre inesperado: los del simulador quedan en el Mac
  find "$HOME/Library/Logs/DiagnosticReports" -name 'Lectura Veloz*' -mmin -30 -exec cp {} "$SALIDA/" \; 2>/dev/null || true
  xcrun simctl shutdown "$UDID" >/dev/null 2>&1 || true
  exit "$codigo"
}
trap terminar EXIT

xcrun simctl boot "$UDID" 2>/dev/null || true   # ya arrancado: no pasa nada
xcrun simctl bootstatus "$UDID" -b
xcrun simctl install "$UDID" "$APP"
xcrun simctl spawn "$UDID" log stream --level debug --style compact \
  --predicate 'process == "Lectura Veloz"' > "$REG-sistema.log" 2>&1 &
LOG_PID=$!
# Sin esto iOS pregunta «¿Abrir en Lectura Veloz?» y no hay quien lo toque
xcrun simctl spawn "$UDID" defaults write com.apple.launchservices.schemeapproval \
  "com.apple.CoreSimulator.CoreSimulatorBridge-->lecturaveloz" "$ID" || true

PID=
lanzar() {
  # Escribe «com.lecturaveloz.app: <pid>»; el proceso del simulador se ve desde el Mac
  PID=$(xcrun simctl launch --terminate-running-process \
    --stdout="$REG-salida-$1.log" --stderr="$REG-errores-$1.log" "$UDID" "$ID" | sed 's/.*: *//')
  echo "$TIPO: lanzada ($1), pid $PID"
}
viva() {
  kill -0 "$PID" 2>/dev/null || { echo "::error::$TIPO: la app se ha cerrado sola ($1)."; exit 1; }
}
captura() { xcrun simctl io "$UDID" screenshot "$REG-$1.png" >/dev/null; }
# simctl se rinde a los 10 s si el simulador va lento (código 60): se reintenta. Que el enlace
# llegue se comprueba después, en el registro de la app.
abrir() {
  local n
  for n in 1 2 3; do
    xcrun simctl openurl "$UDID" "$1" && return 0
    echo "$TIPO: simctl no pudo abrir el enlace (intento $n)."
    sleep 10
    [ "$(enlaces)" -le "$2" ] || return 0   # llegó aunque simctl no esperase
  done
  echo "::error::$TIPO: el simulador no abre enlaces."; exit 1
}
enlaces() { cat "$REG"-*.log 2>/dev/null | grep -c 'enlace recibido: lecturaveloz' || true; }

lanzar inicio
for _ in $(seq 10); do sleep 2; viva "al arrancar"; done
captura 1-inicio

abrir 'lecturaveloz://read?text=Prueba%20de%20lectura%20veloz%3A%20el%20ni%C3%B1o%20ley%C3%B3%20cien%20p%C3%A1ginas.' 0
for _ in $(seq 5); do sleep 2; viva "al abrir un enlace"; done
captura 2-enlace
[ "$(enlaces)" -gt 0 ] || { echo "::error::$TIPO: el enlace no ha llegado a la app; mira la captura 2-enlace."; exit 1; }

# Con la app cerrada. Hace falta tao 0.38 (Tauri 2.13) o posterior: antes se perdía.
xcrun simctl terminate "$UDID" "$ID" || true
sleep 2
ANTES=$(enlaces)
abrir 'lecturaveloz://read?text=Arranque%20desde%20un%20enlace.' "$ANTES"
for _ in $(seq 20); do sleep 2; [ "$(enlaces)" -le "$ANTES" ] || break; done
sleep 5
captura 3-enlace-en-frio
grep -q "$ID" <<< "$(xcrun simctl spawn "$UDID" launchctl list)" \
  || { echo "::error::$TIPO: la app no sigue abierta tras arrancar desde un enlace."; exit 1; }
[ "$(enlaces)" -gt "$ANTES" ] || { echo "::error::$TIPO: se ha perdido el enlace con el que se abrió la app; mira la captura 3-enlace-en-frio."; exit 1; }

# Un documento en el buzón: la web lo pide, Rust lo lee y borra la copia
xcrun simctl terminate "$UDID" "$ID" || true
BUZON="$(xcrun simctl get_app_container "$UDID" "$ID" data)/Documents/Inbox"
mkdir -p "$BUZON"
printf 'Documento de prueba abierto desde otra app en iOS.\n' > "$BUZON/Prueba ñ.txt"
lanzar documento
for _ in $(seq 20); do
  sleep 2; viva "al abrir un documento"
  [ -n "$(ls -A "$BUZON")" ] || break
done
sleep 3; viva "tras leer el documento"
captura 4-documento
[ -z "$(ls -A "$BUZON")" ] || { echo "::error::$TIPO: la app no ha leído el documento del buzón."; exit 1; }
echo "$TIPO: todo bien."
