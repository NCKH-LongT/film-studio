pipeline {
  agent any
  tools {
    nodejs 'node22'
  }
  options {
    skipDefaultCheckout()
    disableConcurrentBuilds()
    timestamps()
    timeout(time: 45, unit: 'MINUTES')
  }
  environment { ENABLE_PAID_PROVIDERS = 'false' }
  stages {
    stage('Install and check') {
      steps {
        script {
          env.FILM_GIT_BRANCH = checkout(scm).GIT_BRANCH
        }
        sh '''
          node --version
          corepack --version
          corepack enable pnpm
          corepack prepare pnpm@12.18.0 --activate
          pnpm --version
        '''
        sh 'pnpm install --frozen-lockfile && pnpm db:generate && pnpm check'
      }
    }
    stage('Local integration') {
      environment {
        COMPOSE_FILE = 'docker-compose.yml:compose.jenkins.yml'
        COMPOSE_PROJECT_NAME = "filmstudio-ci-${env.BUILD_NUMBER}"
      }
      steps {
        writeFile file: 'compose.jenkins.yml', text: '''
x-app-image: &app-image
  image: film-studio:${COMPOSE_PROJECT_NAME}
services:
  postgres:
    ports: !reset []
  redis:
    ports: !reset []
  minio:
    ports: !reset []
  api:
    <<: *app-image
    ports: !reset []
  web:
    <<: *app-image
    ports: !reset []
  ai-worker: *app-image
  media-worker: *app-image
  render-worker: *app-image
'''
        sh '''
          cp .env.example .env
          sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$(openssl rand -hex 32)/" .env
          docker compose config --quiet
          docker compose build api
          docker compose --profile app up -d --no-build
          docker compose --profile app exec -T api node -e '
            (async () => {
              for (let attempt = 0; attempt < 60; attempt++) {
                try {
                  const response = await fetch("http://127.0.0.1:43181/v1/health", {
                    signal: AbortSignal.timeout(2000)
                  });
                  if (response.ok) return;
                } catch {}
                await new Promise(resolve => setTimeout(resolve, 2000));
              }
              throw new Error("API health check failed inside the API container");
            })().catch(error => {
              console.error(error);
              process.exitCode = 1;
            });
          '
          node --input-type=module <<'NODE'
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';

// Forward each test connection through Compose exec, even on a containerized agent.
const dialApi = `
  const socket = require('node:net').connect(43181, '127.0.0.1');
  socket.on('error', error => { console.error(error); process.exit(1); });
  socket.on('close', () => process.stdin.pause());
  process.stdin.pipe(socket);
  socket.pipe(process.stdout);
`;
const connections = new Set();
const server = createServer(socket => {
  connections.add(socket);
  const tunnel = spawn('docker', ['compose', '--profile', 'app', 'exec', '-T', 'api', 'node', '-e', dialApi], {
    stdio: ['pipe', 'pipe', 'inherit']
  });
  tunnel.on('error', error => socket.destroy(error));
  tunnel.stdin.on('error', error => socket.destroy(error));
  socket.on('error', error => console.error(error.message));
  socket.once('close', () => {
    connections.delete(socket);
    tunnel.kill();
  });
  tunnel.once('close', () => socket.end());
  socket.pipe(tunnel.stdin);
  tunnel.stdout.pipe(socket);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const testEnv = { ...process.env, API_URL: 'http://127.0.0.1:' + server.address().port };
try {
  for (const test of ['smoke', 'zip', 'production', 'episode', 'bridge', 'generation', 'frames', 'video', 'render', 'recovery']) {
    const run = spawn('pnpm', ['test:' + test], { env: testEnv, stdio: 'inherit' });
    const [code, signal] = await once(run, 'exit');
    if (code !== 0) throw new Error('test:' + test + ' failed (' + (signal || code) + ')');
  }
} finally {
  server.close();
  for (const socket of connections) socket.destroy();
}
NODE
        '''
      }
      post {
        always {
          sh 'docker compose --profile app ps -a || true'
          sh 'docker compose --profile app logs --no-color --tail=100 > compose.log 2>&1 || true'
          archiveArtifacts artifacts: 'compose.log', allowEmptyArchive: true
          sh 'docker compose --profile app down --volumes --remove-orphans || true'
          sh 'rm -f .env compose.jenkins.yml'
        }
      }
    }
    stage('Deploy') {
      when {
        expression { (env.BRANCH_NAME ?: env.FILM_GIT_BRANCH) in ['main', 'origin/main', 'refs/heads/main', 'refs/remotes/origin/main'] }
      }
      steps {
        writeFile file: 'compose.production.generated.yml', text: '''
x-app: &app
  image: film-studio:${FILM_DEPLOY_IMAGE_TAG:?}
  restart: unless-stopped
x-backend: &backend
  <<: *app
  env_file: !override
    - "${FILM_PROD_ENV_FILE:?}"
services:
  postgres:
    ports: !reset []
    restart: unless-stopped
    environment:
      POSTGRES_PASSWORD: "${FILM_POSTGRES_PASSWORD:?}"
  redis:
    ports: !reset []
    restart: unless-stopped
    command: ["redis-server", "--appendonly", "yes"]
  minio:
    ports: !reset []
    restart: unless-stopped
    environment:
      MINIO_ROOT_USER: "${S3_ACCESS_KEY:?}"
      MINIO_ROOT_PASSWORD: "${S3_SECRET_KEY:?}"
  api:
    <<: *backend
    ports: !reset []
    environment:
      DATABASE_URL: "postgresql://film:${FILM_POSTGRES_PASSWORD:?}@postgres:5432/filmstudio?schema=public"
  web:
    <<: *app
    ports: !override
      - "127.0.0.1:${FILM_WEB_HOST_PORT:-47180}:43180"
  ai-worker:
    <<: *backend
    environment:
      DATABASE_URL: "postgresql://film:${FILM_POSTGRES_PASSWORD:?}@postgres:5432/filmstudio?schema=public"
  media-worker:
    <<: *backend
    environment:
      DATABASE_URL: "postgresql://film:${FILM_POSTGRES_PASSWORD:?}@postgres:5432/filmstudio?schema=public"
  render-worker:
    <<: *backend
    environment:
      DATABASE_URL: "postgresql://film:${FILM_POSTGRES_PASSWORD:?}@postgres:5432/filmstudio?schema=public"
'''
        sh '''
          set +x
          umask 077
          secret_dir="${JENKINS_HOME:?Deploy must run on the Jenkins node with persistent storage}/filmstudio-prod"
          mkdir -p "$secret_dir"
          export FILM_PROD_ENV_FILE="$secret_dir/.env"
          if [ ! -f "$FILM_PROD_ENV_FILE" ]; then
            jwt_secret=$(openssl rand -hex 32)
            postgres_password=$(openssl rand -hex 24)
            s3_password=$(openssl rand -hex 24)
            cat > "$FILM_PROD_ENV_FILE.tmp" <<EOF
JWT_SECRET=$jwt_secret
FILM_POSTGRES_PASSWORD=$postgres_password
S3_ACCESS_KEY=filmstudio
S3_SECRET_KEY=$s3_password
S3_BUCKET=film-studio
ENABLE_PAID_PROVIDERS=false
MCP_LOCAL_DEV=false
EOF
            mv "$FILM_PROD_ENV_FILE.tmp" "$FILM_PROD_ENV_FILE"
          fi
          export FILM_DEPLOY_IMAGE_TAG="filmstudio-ci-$BUILD_NUMBER"
          set -x

          production() {
            docker compose --env-file "$FILM_PROD_ENV_FILE" -p filmstudio-prod \\
              -f docker-compose.yml -f compose.production.generated.yml --profile app "$@"
          }
          production config --quiet
          production up -d --no-build --pull never api web ai-worker media-worker render-worker
          production ps -a
          for endpoint in api:43181/v1/health web:43180/; do
            service=${endpoint%%:*}
            url="http://127.0.0.1:${endpoint#*:}"
            ready=false
            for attempt in $(seq 1 60); do
              if production exec -T "$service" node -e '
                fetch(process.argv[1], { redirect: "manual", signal: AbortSignal.timeout(2000) })
                  .then(response => { if (response.status >= 400) process.exitCode = 1; })
                  .catch(() => { process.exitCode = 1; });
              ' "$url"; then
                ready=true
                break
              fi
              sleep 2
            done
            if [ "$ready" != true ]; then
              production logs --no-color --tail=80 "$service"
              exit 1
            fi
          done
          running_services=$(production ps --status running --services)
          for service in postgres redis minio api web ai-worker media-worker render-worker; do
            if ! printf '%s\\n' "$running_services" | grep -Fxq "$service"; then
              production logs --no-color --tail=80 "$service"
              exit 1
            fi
          done
          production ps
        '''
      }
      post {
        always {
          sh 'rm -f compose.production.generated.yml'
        }
      }
    }
  }
}
