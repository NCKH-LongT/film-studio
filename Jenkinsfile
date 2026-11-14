pipeline {
  agent any
  tools { nodejs 'node22' }
  options {
    timestamps()
    disableConcurrentBuilds()
    skipDefaultCheckout(true)
    buildDiscarder(logRotator(numToKeepStr: '20'))
    timeout(time: 45, unit: 'MINUTES')
  }
  triggers { githubPush() }
  stages {
    stage('Checkout main') {
      steps {
        checkout scm
        sh 'test "$(git rev-parse HEAD)" = "$(git rev-parse refs/remotes/origin/main)"'
      }
    }
    stage('Install') {
      steps { sh 'node --version && corepack pnpm install --frozen-lockfile' }
    }
    stage('Generate') {
      steps { sh 'corepack pnpm db:generate' }
    }
    stage('Test') {
      steps { sh 'corepack pnpm test' }
    }
    stage('Typecheck') {
      steps { sh 'corepack pnpm typecheck' }
    }
    stage('Build') {
      steps { sh 'corepack pnpm build' }
    }
    stage('Docker prerequisites') {
      steps { sh 'docker info >/dev/null && docker compose version' }
    }
    stage('Docker build') {
      steps {
        sh 'docker build -t "film-studio:filmstudio-ci-${BUILD_NUMBER}" .'
        sh 'docker build -f apps/whisper/Dockerfile -t "film-studio-whisper:filmstudio-ci-${BUILD_NUMBER}" .'
      }
    }
    stage('Prepare production config') {
      steps {
        withCredentials([file(credentialsId: 'filmstudio-prod-env', variable: 'FILM_PROD_ENV_FILE')]) {
          sh 'bash scripts/deploy-local.sh prepare'
        }
      }
    }
    stage('Validate production config') {
      steps { sh 'bash scripts/deploy-local.sh validate' }
    }
    stage('Start data services') {
      steps { sh 'bash scripts/deploy-local.sh start-data' }
    }
    stage('Verify database credentials') {
      steps { sh 'bash scripts/deploy-local.sh verify-db' }
    }
    stage('Migrate database') {
      steps { sh 'bash scripts/deploy-local.sh migrate' }
    }
    stage('Start application') {
      steps { sh 'bash scripts/deploy-local.sh start-app' }
    }
    stage('API health') {
      steps { sh 'bash scripts/deploy-local.sh health-api' }
    }
    stage('Web health') {
      steps { sh 'bash scripts/deploy-local.sh health-web' }
    }
    stage('Service status') {
      steps { sh 'bash scripts/deploy-local.sh health-services' }
    }
    stage('Finalize release') {
      steps { sh 'bash scripts/deploy-local.sh finalize' }
    }
    stage('Prune dangling images') {
      steps { sh 'docker image prune -f' }
    }
  }
  post {
    unsuccessful {
      sh '''#!/usr/bin/env bash
mkdir -p ci-logs
docker ps -a --filter label=com.docker.compose.project=filmstudio-prod --format '{{.Names}} {{.Status}}' > ci-logs/docker-containers.log 2>&1 || true
for service in api web mcp ai-worker media-worker render-worker whisper postgres redis minio; do
  container=$(docker ps -aq --filter label=com.docker.compose.project=filmstudio-prod --filter "label=com.docker.compose.service=$service" | head -n 1)
  if [ -n "$container" ]; then
    docker logs --timestamps --tail 200 "$container" > "ci-logs/$service.log" 2>&1 || true
  fi
done
'''
      archiveArtifacts artifacts: 'ci-logs/*.log', allowEmptyArchive: true
      sh 'if [ -f scripts/deploy-local.sh ]; then bash scripts/deploy-local.sh rollback; fi'
      echo 'CI/CD failed. See Jenkins console output and archived ci-logs.'
    }
  }
}
