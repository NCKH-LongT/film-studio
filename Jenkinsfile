pipeline {
  agent any
  tools {
    nodejs 'node22'
  }
  options {
    skipDefaultCheckout()
    timestamps()
    timeout(time: 45, unit: 'MINUTES')
  }
  environment { ENABLE_PAID_PROVIDERS = 'false' }
  stages {
    stage('Install and check') {
      steps {
        checkout scm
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
      steps {
        sh '''
          cp .env.example .env
          sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$(openssl rand -hex 32)/" .env
          docker compose build api
          docker compose --profile app up -d --no-build
          for i in $(seq 1 60); do
            if curl -fsS http://localhost:43181/v1/health >/dev/null; then break; fi
            sleep 2
          done
          curl -fsS http://localhost:43181/v1/health
          pnpm test:smoke
          pnpm test:zip
          pnpm test:production
          pnpm test:episode
          pnpm test:bridge
          pnpm test:generation
          pnpm test:frames
          pnpm test:video
          pnpm test:render
          pnpm test:recovery
        '''
      }
      post {
        always {
          sh 'docker compose --profile app logs --no-color --tail=100 > compose.log 2>&1 || true'
          archiveArtifacts artifacts: 'compose.log', allowEmptyArchive: true
          sh 'docker compose --profile app down --remove-orphans || true'
          sh 'rm -f .env'
        }
      }
    }
  }
}
