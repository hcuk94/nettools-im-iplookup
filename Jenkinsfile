pipeline {
  agent { 
        label 'docker-agent-docker'
    } 

  options {
    disableConcurrentBuilds()
    timestamps()
  }

  environment {
    IMAGE_TAG = "${env.BUILD_NUMBER}"
    SSH_CRED_ID = 'ssh-key-cicduser'
    PROD_SERVER_CRED = 'servername-app1'
    PROD_APPDIR_CRED = 'deploypath-nettools-iplookup'
    STAGING_SERVER_CRED = 'servername-app1'
    STAGING_APPDIR_CRED = 'deploypath-nettools-iplookup-sg'
  }

  stages {
    stage('Checkout') {
      steps {
        checkout scm
      }
    }

    stage('Build Docker Image') {
      steps {
        script {
          // Keep deployable images separate; CI branches cannot write release tags.
          env.IMAGE_NAME = (env.BRANCH_NAME == 'main') ? 'nettools-iplookup' :
            (env.BRANCH_NAME == 'staging') ? 'nettools-iplookup-sg' :
            "nettools-iplookup-ci-${env.BUILD_TAG.toLowerCase().replaceAll('[^a-z0-9]+', '-').replaceAll('-+ = (env.BRANCH_NAME == 'main') ? 'docker-compose.yml' : 'docker-compose.staging.yml'
        }
        sh '''
          set -euo pipefail
          echo "==> Building Docker image: ${IMAGE_NAME}:${IMAGE_TAG}"
          docker build \
            --build-arg http_proxy="${http_proxy:-}" \
            --build-arg https_proxy="${https_proxy:-}" \
            --build-arg HTTP_PROXY="${http_proxy:-}" \
            --build-arg HTTPS_PROXY="${https_proxy:-}" \
            -t "${IMAGE_NAME}:${IMAGE_TAG}" \
            -t "${IMAGE_NAME}:latest" .
          echo "==> Saving image to tar"
          docker save "${IMAGE_NAME}:${IMAGE_TAG}" > "${IMAGE_NAME}-${IMAGE_TAG}.tar"
          ls -lh "${IMAGE_NAME}-${IMAGE_TAG}.tar"
        '''
      }
    }

    stage('Deploy') {
      when {
        anyOf {
          branch 'main'
          branch 'staging'
        }
      }
      steps {
        withCredentials([
          string(credentialsId: env.PROD_SERVER_CRED, variable: 'PROD_SERVER'),
          string(credentialsId: env.PROD_APPDIR_CRED, variable: 'PROD_APPDIR'),
          string(credentialsId: env.STAGING_SERVER_CRED, variable: 'STAGING_SERVER'),
          string(credentialsId: env.STAGING_APPDIR_CRED, variable: 'STAGING_APPDIR'),
          sshUserPrivateKey(credentialsId: env.SSH_CRED_ID, keyFileVariable: 'SSH_KEY_FILE', usernameVariable: 'SSH_USER_CRED')
        ]) {
          sh '''
            set -euo pipefail

            # Determine target based on branch
            if [ "$BRANCH_NAME" = "main" ]; then
              DEPLOY_SERVER="$PROD_SERVER"
              DEPLOY_APPDIR="$PROD_APPDIR"
              DEPLOY_TARGET="PRODUCTION"
            else
              DEPLOY_SERVER="$STAGING_SERVER"
              DEPLOY_APPDIR="$STAGING_APPDIR"
              DEPLOY_TARGET="STAGING"
            fi

            SSH_USER_TO_USE="${SSH_USER_CRED:-${SSH_USER:-}}"

            echo "==> Deploying to ${DEPLOY_TARGET}: ${DEPLOY_SERVER}:${DEPLOY_APPDIR}"

            # Transfer image and compose file to server
            echo "==> Transferring image tar to server"
            scp -i "$SSH_KEY_FILE" -o StrictHostKeyChecking=no \
              "${IMAGE_NAME}-${IMAGE_TAG}.tar" \
              "${SSH_USER_TO_USE}@${DEPLOY_SERVER}:${DEPLOY_APPDIR}/"

            # Deploy on remote server
            ssh -i "$SSH_KEY_FILE" -o StrictHostKeyChecking=no \
              "${SSH_USER_TO_USE}@${DEPLOY_SERVER}" <<EOF
set -euo pipefail
cd "$DEPLOY_APPDIR"

echo "==> Loading Docker image"
docker load < "${IMAGE_NAME}-${IMAGE_TAG}.tar"
rm "${IMAGE_NAME}-${IMAGE_TAG}.tar"
echo "==> Tagging image as latest"
docker tag "${IMAGE_NAME}:${IMAGE_TAG}" "${IMAGE_NAME}:latest"

echo "==> Pulling latest code"
git fetch --prune
git checkout "$BRANCH_NAME"
git reset --hard "origin/$BRANCH_NAME"

echo "==> Starting containers with ${DEPLOY_COMPOSE_FILE}"
if docker compose version >/dev/null 2>&1; then
  docker compose -f "$DEPLOY_COMPOSE_FILE" up -d --remove-orphans
else
  docker-compose -f "$DEPLOY_COMPOSE_FILE" up -d --remove-orphans
fi

echo "==> Cleaning up old images"
docker image prune -f || true
EOF
          '''
        }
      }
    }

    stage('Post-deploy API tests') {
      when {
        anyOf {
          branch 'main'
          branch 'staging'
        }
      }
      steps {
        script {
          // Jenkins has network access to both public production and internal staging.
          env.TEST_BASE_URL = (env.BRANCH_NAME == 'main')
            ? 'https://api-iplookup.nettools.im'
            : 'https://api-iplookup-sg.nettools.im'
        }
        sh '''
          set -euo pipefail
          echo "==> Running API tests from Jenkins against ${TEST_BASE_URL}"

          # Run tests using the *built application image* to avoid relying on workspace volume mounts
          # (the Jenkins agent may itself be a container, making -v $PWD unreliable).
          # Ensure container trusts the same CA bundle as the Jenkins Docker host.
          # Corporate/root CAs are commonly installed into the host bundle at:
          #   /etc/ssl/certs/ca-certificates.crt
          # Mounting /etc/ssl/certs also covers hashed cert directories.
          docker run --rm \
            -e BASE_URL="${TEST_BASE_URL}" \
            -e http_proxy="${http_proxy:-}" \
            -e https_proxy="${https_proxy:-}" \
            -e HTTP_PROXY="${http_proxy:-}" \
            -e HTTPS_PROXY="${https_proxy:-}" \
            -e no_proxy="${no_proxy:-}" \
            -e NO_PROXY="${no_proxy:-}" \
            -v /etc/ssl/certs:/etc/ssl/certs:ro \
            -e SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt \
            -e NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt \
            "${IMAGE_NAME}:${IMAGE_TAG}" \
            node --test tests/*.test.js
        '''
      }
    }
  }

  post {
    always {
      sh '''
        # Build may have failed before the image name was assigned.
        if [ -z "${IMAGE_NAME:-}" ]; then exit 0; fi
        # Clean up local image tar
        rm -f "${IMAGE_NAME}-${IMAGE_TAG}.tar" || true
        # Optionally clean up local images to save disk
        docker image rm -f "${IMAGE_NAME}:${IMAGE_TAG}" "${IMAGE_NAME}:latest" 2>/dev/null || true
      '''
    }
    success {
      echo "Deployment succeeded for ${env.BRANCH_NAME}"
    }
    failure {
      echo "Deployment failed for ${env.BRANCH_NAME}"
    }
  }
}
, '')}"
          env.DEPLOY_COMPOSE_FILE = (env.BRANCH_NAME == 'main') ? 'docker-compose.yml' : 'docker-compose.staging.yml'
        }
        sh '''
          set -euo pipefail
          echo "==> Building Docker image: ${IMAGE_NAME}:${IMAGE_TAG}"
          docker build \
            --build-arg http_proxy="${http_proxy:-}" \
            --build-arg https_proxy="${https_proxy:-}" \
            --build-arg HTTP_PROXY="${http_proxy:-}" \
            --build-arg HTTPS_PROXY="${https_proxy:-}" \
            -t "${IMAGE_NAME}:${IMAGE_TAG}" \
            -t "${IMAGE_NAME}:latest" .
          echo "==> Saving image to tar"
          docker save "${IMAGE_NAME}:${IMAGE_TAG}" > "${IMAGE_NAME}-${IMAGE_TAG}.tar"
          ls -lh "${IMAGE_NAME}-${IMAGE_TAG}.tar"
        '''
      }
    }

    stage('Deploy') {
      when {
        anyOf {
          branch 'main'
          branch 'staging'
        }
      }
      steps {
        withCredentials([
          string(credentialsId: env.PROD_SERVER_CRED, variable: 'PROD_SERVER'),
          string(credentialsId: env.PROD_APPDIR_CRED, variable: 'PROD_APPDIR'),
          string(credentialsId: env.STAGING_SERVER_CRED, variable: 'STAGING_SERVER'),
          string(credentialsId: env.STAGING_APPDIR_CRED, variable: 'STAGING_APPDIR'),
          sshUserPrivateKey(credentialsId: env.SSH_CRED_ID, keyFileVariable: 'SSH_KEY_FILE', usernameVariable: 'SSH_USER_CRED')
        ]) {
          sh '''
            set -euo pipefail

            # Determine target based on branch
            if [ "$BRANCH_NAME" = "main" ]; then
              DEPLOY_SERVER="$PROD_SERVER"
              DEPLOY_APPDIR="$PROD_APPDIR"
              DEPLOY_TARGET="PRODUCTION"
            else
              DEPLOY_SERVER="$STAGING_SERVER"
              DEPLOY_APPDIR="$STAGING_APPDIR"
              DEPLOY_TARGET="STAGING"
            fi

            SSH_USER_TO_USE="${SSH_USER_CRED:-${SSH_USER:-}}"

            echo "==> Deploying to ${DEPLOY_TARGET}: ${DEPLOY_SERVER}:${DEPLOY_APPDIR}"

            # Transfer image and compose file to server
            echo "==> Transferring image tar to server"
            scp -i "$SSH_KEY_FILE" -o StrictHostKeyChecking=no \
              "${IMAGE_NAME}-${IMAGE_TAG}.tar" \
              "${SSH_USER_TO_USE}@${DEPLOY_SERVER}:${DEPLOY_APPDIR}/"

            # Deploy on remote server
            ssh -i "$SSH_KEY_FILE" -o StrictHostKeyChecking=no \
              "${SSH_USER_TO_USE}@${DEPLOY_SERVER}" <<EOF
set -euo pipefail
cd "$DEPLOY_APPDIR"

echo "==> Loading Docker image"
docker load < "${IMAGE_NAME}-${IMAGE_TAG}.tar"
rm "${IMAGE_NAME}-${IMAGE_TAG}.tar"
echo "==> Tagging image as latest"
docker tag "${IMAGE_NAME}:${IMAGE_TAG}" "${IMAGE_NAME}:latest"

echo "==> Pulling latest code"
git fetch --prune
git checkout "$BRANCH_NAME"
git reset --hard "origin/$BRANCH_NAME"

echo "==> Starting containers with ${DEPLOY_COMPOSE_FILE}"
if docker compose version >/dev/null 2>&1; then
  docker compose -f "$DEPLOY_COMPOSE_FILE" up -d --remove-orphans
else
  docker-compose -f "$DEPLOY_COMPOSE_FILE" up -d --remove-orphans
fi

echo "==> Cleaning up old images"
docker image prune -f || true
EOF
          '''
        }
      }
    }

    stage('Post-deploy API tests') {
      when {
        anyOf {
          branch 'main'
          branch 'staging'
        }
      }
      steps {
        script {
          // Public endpoints (Jenkins has network access; no need to exec tests on the app hosts)
          env.TEST_BASE_URL = (env.BRANCH_NAME == 'main')
            ? 'https://api-iplookup.nettools.im'
            : 'https://api-iplookup-sg.nettools.im'
        }
        sh '''
          set -euo pipefail
          echo "==> Running API tests from Jenkins against ${TEST_BASE_URL}"

          # Run tests using the *built application image* to avoid relying on workspace volume mounts
          # (the Jenkins agent may itself be a container, making -v $PWD unreliable).
          # Ensure container trusts the same CA bundle as the Jenkins Docker host.
          # Corporate/root CAs are commonly installed into the host bundle at:
          #   /etc/ssl/certs/ca-certificates.crt
          # Mounting /etc/ssl/certs also covers hashed cert directories.
          docker run --rm \
            -e BASE_URL="${TEST_BASE_URL}" \
            -e http_proxy="${http_proxy:-}" \
            -e https_proxy="${https_proxy:-}" \
            -e HTTP_PROXY="${http_proxy:-}" \
            -e HTTPS_PROXY="${https_proxy:-}" \
            -e no_proxy="${no_proxy:-}" \
            -e NO_PROXY="${no_proxy:-}" \
            -v /etc/ssl/certs:/etc/ssl/certs:ro \
            -e SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt \
            -e NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt \
            "${IMAGE_NAME}:${IMAGE_TAG}" \
            node --test tests/*.test.js
        '''
      }
    }
  }

  post {
    always {
      sh '''
        # Clean up local image tar
        rm -f "${IMAGE_NAME}-${IMAGE_TAG}.tar" || true
        # Optionally clean up local images to save disk
        docker image rm -f "${IMAGE_NAME}:${IMAGE_TAG}" "${IMAGE_NAME}:latest" 2>/dev/null || true
      '''
    }
    success {
      echo "Deployment succeeded for ${env.BRANCH_NAME}"
    }
    failure {
      echo "Deployment failed for ${env.BRANCH_NAME}"
    }
  }
}
