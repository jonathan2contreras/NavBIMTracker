# Despliegue automático de BIMTracker

El servidor revisa la rama `main` cada 5 minutos y, si hay un commit nuevo, actualiza el código y reconstruye los contenedores (`frontend` y `backend`). Ya no hace falta entrar por SSH en cada despliegue.

## Instalación (una sola vez)

En el servidor, trae el código nuevo y activa la tarea programada:

```bash
cd ~/NavBIMTracker && git pull origin main && chmod +x deploy/autopull.sh && (crontab -l 2>/dev/null; echo "*/5 * * * * $HOME/NavBIMTracker/deploy/autopull.sh >> $HOME/autopull.log 2>&1") | crontab -
```

Comprobar que quedó registrada:

```bash
crontab -l
```

## Cómo funciona

`deploy/autopull.sh`:

1. `git fetch` de la rama configurada.
2. Si el commit local es igual al remoto, no hace nada.
3. Si cambió: `git reset --hard origin/main` y `docker compose -f deploy/docker-compose.prod.yml up -d --build`.
4. Un bloqueo (`flock`) evita dos ejecuciones simultáneas.

Registro de cada ejecución: `~/autopull.log`.

Variables opcionales: `REPO_DIR` (por defecto `$HOME/NavBIMTracker`) y `BRANCH` (por defecto `main`).

Desplegar al instante sin esperar los 5 minutos:

```bash
~/NavBIMTracker/deploy/autopull.sh
```

> Aviso: el script usa `git reset --hard`, así que cualquier cambio hecho a mano en el código del servidor se descarta. La configuración (`.env`) no se toca porque no está versionada.

## Alternativa: GitHub Actions

Si prefieres que GitHub se conecte al servidor y despliegue en cada push, crea el archivo `.github/workflows/deploy.yml` desde la web de GitHub (Add file → Create new file) con este contenido:

```yaml
name: Deploy BIMTracker

on:
  push:
    branches: [main]
  workflow_dispatch:

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - name: Reconstruir el servidor
        uses: appleboy/ssh-action@v1.0.3
        with:
          host: ${{ secrets.VPS_HOST }}
          username: ${{ secrets.VPS_USER }}
          key: ${{ secrets.VPS_SSH_KEY }}
          port: 22
          command_timeout: 30m
          script: |
            set -e
            cd ~/NavBIMTracker
            git fetch --prune origin main
            git reset --hard origin/main
            docker compose -f deploy/docker-compose.prod.yml up -d --build
            docker image prune -f
```

Después, en el repositorio: Settings → Secrets and variables → Actions, y añade `VPS_HOST`, `VPS_USER` y `VPS_SSH_KEY` (la clave privada cuyo par público ya esté autorizado en el servidor).
