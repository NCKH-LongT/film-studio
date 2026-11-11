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
  for (const test of ['smoke', 'zip', 'production', 'episode', 'bridge', 'generation', 'ai-studio', 'mcp-ui', 'frames', 'video', 'render', 'recovery']) {
    const run = spawn('pnpm', ['test:' + test], { env: testEnv, stdio: 'inherit' });
    const [code, signal] = await once(run, 'exit');
    if (code !== 0) throw new Error('test:' + test + ' failed (' + (signal || code) + ')');
  }
} finally {
  server.close();
  for (const socket of connections) socket.destroy();
}
NODE        '''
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
        withCredentials([
          sshUserPrivateKey(credentialsId: 'filmstudio-deploy-ssh-key', keyFileVariable: 'FILM_DEPLOY_KEY', usernameVariable: 'FILM_DEPLOY_USER'),
          string(credentialsId: 'filmstudio-deploy-host', variable: 'FILM_DEPLOY_HOST'),
          file(credentialsId: 'filmstudio-deploy-known-hosts', variable: 'FILM_DEPLOY_KNOWN_HOSTS'),
          file(credentialsId: 'filmstudio-prod-env', variable: 'FILM_PROD_ENV_FILE')
        ]) {
          sh 'bash scripts/deploy-remote.sh'
        }
      }
    }
  }
}
