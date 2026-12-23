#!/usr/bin/env bash
# Constrói uma imagem do deploy só quando muda algum arquivo que entra nela.
#
#   docker/build-if-changed.sh IMAGEM DOCKERFILE      (na raiz do repo, dentro do ci-deployer)
#
# Quem lista os arquivos é o próprio Docker: o estágio `inputs` de cada Dockerfile vê exatamente o
# mesmo contexto do build de verdade, já com o .dockerignore dele. O hash dessa lista com o do
# Dockerfile vai no rótulo br.com.muhbianco.inputs da imagem. Se o host já tem uma imagem com o
# mesmo rótulo, é ela que sobe, e o container que já roda essa imagem não reinicia.
#
# Olha o conteúdo, e não o diff do push, de propósito: um deploy que falhou antes, ou um rollback
# feito à mão na hel1, não deixa nada para trás.
#
# - A tag da imagem escolhida fica em .image-IMAGEM, na raiz: o commit que a construiu, que pode ser
#   mais antigo que o deste push. Quem marca :latest é o docker/up-image.sh.
# - Imagem reaproveitada não ganha a tag do commit novo: a limpeza diária guarda as 5 tags mais
#   novas, e tag repetida empurraria para fora as versões de rollback.
# - Valor novo de build entra como ARG ou ENV no Dockerfile, que faz parte da chave. Um --build-arg
#   acrescentado aqui não faria.
# - Fora da conta: a base node:24-alpine do site, que só atualiza quando ele é construído.
# - Para construir de novo sem mudar código, mude qualquer coisa no Dockerfile, até um comentário.
set -euo pipefail

[ $# -eq 2 ] || { echo "uso: $0 IMAGEM DOCKERFILE" >&2; exit 2; }
image=$1 file=$2 sha=${CI_COMMIT_SHA:?}
label=br.com.muhbianco.inputs
rm -f ".image-$image"

out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
docker build --quiet --file "$file" --target inputs --output "type=local,dest=$out" . >/dev/null
[ -s "$out/inputs" ] || { echo "build-if-changed: lista de arquivos vazia ($file)" >&2; exit 1; }
key=$(cat "$out/inputs" "$file" | sha256sum | cut -d' ' -f1)
echo "build-if-changed: $image, $(($(wc -l <"$out/inputs") / 2)) arquivos, chave ${key:0:12}"

# Um build por vez de cada imagem: dois pipelines juntos com o mesmo conteúdo fariam duas imagens
# iguais com ids diferentes, e a segunda reiniciaria o serviço à toa.
exec 9>"${HEL1_DEPLOY_STATE:?}/build-$image.lock"
flock -w 3600 9 || { echo "build-if-changed: timeout no lock de $image" >&2; exit 1; }

ids=$(docker image ls --no-trunc --quiet --filter "reference=$image" --filter "label=$label=$key")
id=${ids%%$'\n'*}
if [ -n "$id" ]; then
  sha=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$id")
  # A limpeza pode ter tirado a tag do commit de uma imagem que ainda está no ar por :latest.
  docker tag "$id" "$image:${sha:0:12}"
  echo "build-if-changed: nada mudou, vale a imagem que já existe: $image:${sha:0:12}"
else
  hel1-build --image "$image" --tag "${sha:0:12}" --local --file "$file" --build-arg "INPUTS=$key"
fi
echo "${sha:0:12}" >".image-$image"
