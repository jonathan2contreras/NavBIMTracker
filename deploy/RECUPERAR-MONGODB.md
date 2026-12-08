# Recuperar la conexion con MongoDB sin borrar datos

El error AuthenticationFailed (codigo 18) impide arrancar la API y provoca el 502. El estado Healthy de MongoDB solo comprueba que responde a ping: no demuestra que acepte la contrasena de la API.

## Ejecutar en el VPS

Desde la terminal del servidor, copia este bloque:

```bash
cd ~/NavBIMTracker && git pull --ff-only && bash deploy/repair-mongo.sh
```

La reparacion carga expresamente deploy/.env, comprueba el acceso real y evita que el despliegue automatico se solape con ella. Las credenciales se pasan al controlador por separado, sin incluirlas en una URL, para admitir caracteres especiales.

- Si las credenciales ya son validas, solo recrea la API con la conexion corregida.
- Si MongoDB las rechaza, pide en la terminal un usuario administrador original y su contrasena de MongoDB. No son las credenciales de acceso a la web. La contrasena no aparece en pantalla ni se escribe en un archivo o en el historial de comandos.
- Solo con esas credenciales validas y tu confirmacion crea el usuario configurado si falta, o cambia la contrasena del usuario configurado si existe. Si otros servicios usan ese mismo usuario, tambien necesitaran la contrasena configurada.
- Si no conoces una cuenta administradora valida, cancela dejando el usuario vacio. No se desactiva la autenticacion ni se borra ningun volumen. Recupera antes las credenciales de tu gestor de contrasenas o una copia privada anterior de la configuracion. No compartas contrasenas por el chat.

## Comprobar el acceso publico

Al terminar, el script espera a que la API supere su comprobacion de salud interna. Despues ejecuta:

```bash
curl --max-time 20 -sS -o /dev/null -w "API: %{http_code}\n" https://grcontreras.es/api/
```

Si la comprobacion interna pasa pero el acceso publico sigue en 502, queda por revisar el proxy; no vuelvas a cambiar las credenciales por ese motivo.

## Importante

MONGO_INITDB_ROOT_USERNAME y MONGO_INITDB_ROOT_PASSWORD solo crean la cuenta durante la primera inicializacion. Cambiar el archivo de configuracion o reconstruir los contenedores no cambia la contrasena guardada en un volumen existente. No ejecutes docker compose down -v ni elimines mongo-data para intentar repararlo.
