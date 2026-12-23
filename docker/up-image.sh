#!/usr/bin/env bash
# Põe no ar a imagem que o docker/build-if-changed.sh escolheu.
#
#   hel1-deploy exec ... -- docker/up-image.sh IMAGEM SERVIÇO      (na raiz do repo)
#
# O :latest só muda aqui, com o lock do hel1-deploy e depois de ele conferir a ordem: os pipelines têm
# durações bem diferentes (a simulação do jogo roda ou não), e um atrasado não pode deixar o :latest
# numa versão mais velha que a que está no ar.
#
# Com o serviço desligado no overlay (COMPOSE_PROFILES no .env de /usr/src/stoat), o :latest anda do
# mesmo jeito: quem religar tem de subir a versão atual.
set -euo pipefail

[ $# -eq 2 ] || { echo "uso: $0 IMAGEM SERVIÇO" >&2; exit 2; }
image=$1 service=$2
tag=$(cat ".image-$image")
[ -n "$tag" ] || { echo "up-image: .image-$image vazio" >&2; exit 1; }

before=$(docker image inspect --format '{{join .RepoTags " "}}' "$image:latest" 2>/dev/null || true)
echo "up-image: $image:latest era [${before:-nada}] e passa a ser $image:$tag"
docker tag "$image:$tag" "$image:latest"

cd /usr/src/stoat
# Numa variável, e não num pipe: com pipefail, o grep -q que sai cedo derrubaria o compose e o
# serviço ligado passaria por desligado.
services=$(docker compose -p stoat config --services)
if ! grep -qx "$service" <<<"$services"; then
  echo "up-image: $service está desligado no overlay (COMPOSE_PROFILES); imagem pronta, nada a subir"
  exit 0
fi
docker compose -p stoat up -d --no-deps "$service"
