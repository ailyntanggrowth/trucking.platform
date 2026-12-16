# Plan: WhatsApp Business + Inteligencia Artificial
M&A King's Truck Service · 2 de diciembre de 2026 · **Solo plan: no se ha programado ni conectado nada.**

> Tu mensaje llegó cortado en «Si hay dudas» (sección 5). Falta esa parte y las que sigan.

---

## 1. Lo que ya tiene tu plataforma (revisado)

| Ya existe y se puede aprovechar | Falta |
|---|---|
| Cargas con número, broker, chofer, ciudad/estado, fechas, precio, estado y notas | Direcciones completas, horarios, mercancía, paradas extra, instrucciones especiales |
| Cancelar una carga guarda motivo, fecha e historial, sin borrarla | Guardar el mensaje de WhatsApp que originó la cancelación |
| Estado de aprobación (Pendiente / Aprobada / Rechazada) | Una pantalla de «Por revisar» |
| Guardado privado de documentos en Supabase | Guardar el Rate Confirmation original junto a su carga |
| Cada acción del servidor comprueba quién eres y de qué compañía | Recibir mensajes de WhatsApp, IA y avisos |

Datos de hoy que afectan el proyecto:
- De 378 cargas, solo 2 tienen broker y 14 tienen ciudad. La IA llenaría justo eso.
- Ninguno de los 30 choferes activos tiene teléfono guardado. Hace falta para saber de quién es una conversación privada.
- Hoy las cargas entran **solo a mano** (la Hoja de Google se quitó el 2 de diciembre). Con WhatsApp habría dos entradas: antes de crear una carga se comprueba si el número ya existe.

La palabra CANCELLED de tu documento corresponde a «Cancelada», que ya existe. Se usa esa.

---

## 2. Riesgos que debes conocer antes de decidir

**Suspensión de WhatsApp.** Evolution API usa una conexión **no oficial**. Va contra las condiciones de WhatsApp. Tu número puede ser suspendido por un tiempo o **para siempre**, sin aviso. Si es el número con el que trabajas con choferes y dispatchers, perderías esa comunicación. Solo leer (sin enviar nada automático) baja el riesgo, pero **no lo quita**.

**Tu decisión (2 dic): usar tu número.** (Yo había recomendado un número aparte, agregado a tus grupos de trabajo.) Si lo suspenden, tu número principal sigue funcionando. La desventaja: ese número no ve tus conversaciones privadas; los choferes tendrían que enviar los documentos al grupo o a ese número.

**Privacidad.** Al vincular un número, el servidor de conexión recibe todo lo que llega a ese número, también lo personal. Lo no autorizado se descarta sin guardarlo y sin enviarlo a Claude, pero sí pasa por ese servidor. Otra razón para el número aparte. Conviene además avisar a choferes y dispatchers de que los mensajes de trabajo se procesan automáticamente.

**Errores de lectura.** La IA puede leer mal un número o un precio. Por eso nada dudoso entra directo.

**Desconexión.** Si el teléfono principal pasa cerca de dos semanas sin conectarse, WhatsApp desvincula la sesión. Lo que llegue mientras está desconectado **no se procesará** (así lo pediste) y habrá que revisarlo a mano.

---

## 3. Cómo funcionaría

```
WhatsApp → Evolution API (Railway) → Filtro (Railway) → Supabase → Claude API → «Por revisar» o Cargas
                                          │
                                          └─ lo no autorizado se descarta aquí
```

**El filtro** deja pasar un mensaje solo si cumple todo:
1. La automatización está encendida.
2. Es posterior al momento en que la activaste (y, tras una pausa o reconexión, posterior a la reconexión).
3. Viene de un grupo o conversación que tú autorizaste.
4. No se había recibido antes (cada mensaje tiene un identificador único).

Además, Evolution API se configura para no sincronizar historial ni guardar mensajes. Hay que verificarlo en su documentación y probarlo antes de usar un número real.

**En tu plataforma** habría un apartado nuevo «WhatsApp», solo para dueña y administrador: código QR, estado de conexión, lista de grupos y chats con interruptores, encender/pausar, «Por revisar» y avisos.

**Tus módulos actuales no se cambian.** Los datos nuevos van en tablas nuevas. Una carga leída por la IA entra como «Pendiente» y no cuenta en recorridos, resumen ni invoice hasta aprobarse (esto se comprueba pantalla por pantalla en la Etapa 1).

---

## 4. Reglas de la IA

**Rate Confirmation:** guarda el original, extrae los datos de tu lista y busca si el número de carga ya existe.
- Falta un dato importante (número, chofer, precio, recogida o entrega) → «Por revisar».
- El número ya existe → no crea otra; te muestra las diferencias.
- El chofer del grupo no coincide con el del documento → «Por revisar».
- Nunca rellena lo que no está escrito.

**Cancelaciones:** solo de personas que tú autorices. Debe coincidir el número de carga y el chofer. Con cualquier duda, no cancela: te avisa. Nunca borra.

El texto de un mensaje o documento se trata como **información**, nunca como orden para la IA o el sistema.

---

## 5. Etapas

| Etapa | Qué se hace | Riesgo para tu WhatsApp |
|---|---|---|
| 0. Decisiones | Número, cuentas, costos, verificar Evolution API. Respaldo completo | Ninguno |
| 1. IA sin WhatsApp | **Tú subes el PDF o la foto** a la plataforma y la IA lo lee y propone la carga | Ninguno |
| 2. Prueba de conexión | Railway + Evolution API con un **número de prueba** y un grupo de prueba | Solo el de prueba |
| 3. Observación | Tu número elegido, **solo con tu autorización expresa**. Lee y propone; no registra nada solo | Sí |
| 4. Automático | Registra las cargas completas y claras; lo demás a revisión | Sí |
| 5. Cancelaciones y avisos | Cancelaciones, aviso de desconexión, reconexión controlada | Sí |

Recomiendo empezar por la **Etapa 1**: ya te ahorra escribir las cargas, te deja medir cuánto acierta con tus documentos reales y no toca WhatsApp. Si no acierta bien, se sabe antes de pagar y arriesgar lo demás.

Cada etapa se prueba y se sube por separado, y puedes parar en cualquiera.

---

## 6. Costos aproximados (estimación, depende del volumen)

- **Claude API** (cuenta y cobro aparte de tu suscripción de Claude). Con el modelo Claude Opus 5.5 ($4 por millón de tokens de entrada, $20 de salida):
  - Leer un Rate Confirmation: unos 5 centavos. Con 130–170 al mes, unos **$7–9 al mes**.
  - Revisar mensajes de texto: cerca de 1 centavo cada uno. Con 200 al día serían unos **$60 al mes**. Para esa parte existe un modelo mucho más barato (Claude Haiku 5.5), que la bajaría a pocos dólares. Esa elección es tuya; se prueba antes.
- **Railway:** pago mensual. Confirmo el precio en la Etapa 0.
- **Vercel y Supabase:** probablemente sigan igual al principio. Se confirma en la Etapa 0, junto con el espacio para guardar documentos.

Las claves (Claude, Railway, Evolution) las escribes tú en Vercel y Railway. No me las pegues en el chat.

---

## 7. Lo que necesito de ti

1. El resto del mensaje que se cortó después de «Si hay dudas».
2. ~~¿Número actual o aparte?~~ Decidido: tu número.
3. ¿Qué grupos quieres que lea? ¿Hay un grupo por chofer?
4. ¿Quién puede cancelar una carga?
5. ¿Cuántos mensajes al día llegan, más o menos, a esos grupos?
6. 5 o 6 Rate Confirmations de brokers distintos, y un ejemplo de cómo avisan una cancelación.
7. ¿Cómo quieres que te avise si se desconecta: solo dentro de la plataforma o también por correo?
