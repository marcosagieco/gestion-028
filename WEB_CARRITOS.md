# Carritos abandonados: qué hay que agregar en la web (028import.com)

Si alguien deja su WhatsApp en el checkout y no termina la compra, el bot de 028 le escribe **una sola vez**
para retomarla. Todo eso (cuándo, a quién, el mensaje, el panel) ya está hecho del lado de 028. A la web le
falta avisar el carrito. Son tres cosas.

## 1. Una ruta del servidor que reenvía el carrito

La web tiene que llamar desde su **servidor** (una ruta de Next.js, por ejemplo `/api/carrito`), nunca desde
el navegador: la clave no puede quedar a la vista.

```ts
// app/api/carrito/route.ts
export async function POST(req: Request) {
  const body = await req.json();
  const r = await fetch("https://us-central1-gestion-028.cloudfunctions.net/carritoWeb", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Web-Key": process.env.WEB_CARRITO_KEY! },
    body: JSON.stringify(body),
  });
  return new Response(await r.text(), { status: r.status, headers: { "Content-Type": "application/json" } });
}
```

`WEB_CARRITO_KEY` es una variable de entorno de la web. El valor lo pasa Gino por un canal privado.

## 2. Avisar el carrito desde el checkout

Apenas el campo «Número de WhatsApp» tiene un número completo, y cada vez que cambia el carrito o el nombre
(con un debounce de unos 2 segundos), el checkout llama a `/api/carrito` con:

```json
{
  "carritoId": "id fijo de este carrito (guardalo en localStorage; uno nuevo después de cada compra)",
  "telefono": "lo que escribió el cliente, tal cual",
  "nombre": "Nombre completo",
  "items": [{ "producto": "ELFBAR ICE KING", "variante": "Peach", "cantidad": 2, "precio": 24500 }],
  "total": 49000,
  "link": "https://028import.com/carrito?c=<carritoId>"
}
```

- `variante`, `precio`, `total` y `link` son opcionales.
- El `link` tiene que abrir ese mismo carrito ya armado (ver el punto 3). Si todavía no está, no lo mandes:
  el mensaje sale igual, sin link.
- Solo se aceptan celulares argentinos. Un número que no lo es vuelve con un 400; no hace falta mostrarle
  nada al cliente.

## 3. Avisar cuando se completa la compra (y el link para retomar)

- Cuando `/api/pedidos` sale bien, mandá una última vez lo mismo con `"confirmado": true`. Así el bot no le
  escribe a alguien que ya compró.
- El link para retomar: guardá cada carrito en la base de la web con su `carritoId`, y que
  `/carrito?c=<carritoId>` lo cargue de nuevo en el carrito del navegador y lleve al checkout.

## Cómo probarlo

Mientras esté en modo prueba, el bot solo le escribe al número de prueba de 028. Con ese número:

1. Armá un carrito y cargá el WhatsApp en el checkout, sin confirmar.
2. Pasada una hora (entre las 10 y las 21), tiene que llegarle un mensaje por WhatsApp con los productos.
3. Si responde, el bot ya sabe qué tenía en el carrito y puede cerrar la compra por ahí.

Ante cualquier duda sobre el contrato, está en `AGENTE_API.md`, sección «Carritos abandonados de la web».
