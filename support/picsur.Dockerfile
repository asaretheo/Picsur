# Builds Picsur entirely from the source in this repository.
#
# Nothing is pulled from the original (unmaintained) project's registry, the only
# external inputs are the official node image, alpine packages, npm packages
# pinned by pnpm-lock.yaml and a checksum-verified libvips release.
#
# Build from the repository root:
#   docker build -f support/picsur.Dockerfile -t picsur:local .


# === libvips ===
# Built ourselves because the libvips bundled with sharp has no JPEG XL support.
# Only the loaders for formats Picsur accepts are enabled, the rest (imagemagick,
# pdf, svg, etc.) are left out to keep the attack surface for uploads small.
# Base images are pinned by digest, Dependabot keeps them up to date
FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS vips_builder

ARG VIPS_VERSION=8.18.8
ARG VIPS_SHA256=7871fc98498d90879d866b7de46cb52209dc859de7662dd6f596e7b0ff95014b

RUN apk add --no-cache curl build-base meson pkgconfig glib-dev expat-dev \
    libexif-dev jpeg-dev libjxl-dev openjpeg-dev libpng-dev tiff-dev \
    libheif-dev libwebp-dev cgif-dev libspng-dev lcms2-dev libimagequant-dev

WORKDIR /vips
RUN curl -fsSL -o vips.tar.xz \
      "https://github.com/libvips/libvips/releases/download/v${VIPS_VERSION}/vips-${VIPS_VERSION}.tar.xz" && \
    echo "${VIPS_SHA256}  vips.tar.xz" | sha256sum -c - && \
    tar -xf vips.tar.xz && \
    cd "vips-${VIPS_VERSION}" && \
    meson setup build --prefix=/usr/local --buildtype=release \
      -Dexamples=false -Ddeprecated=false -Ddocs=false -Dcpp-docs=false \
      -Dintrospection=disabled -Dmodules=disabled \
      -Dmagick=disabled -Dpoppler=disabled -Drsvg=disabled -Dpdfium=disabled \
      -Dpangocairo=disabled -Dfontconfig=disabled -Dcfitsio=disabled \
      -Dfftw=disabled -Dmatio=disabled -Dnifti=disabled -Dopenexr=disabled \
      -Dopenslide=disabled -Draw=disabled -Darchive=disabled -Duhdr=disabled \
      -Dppm=false -Danalyze=false -Dradiance=false && \
    meson compile -C build && \
    meson install -C build && \
    rm -rf /vips && \
    # Record which system libraries libvips links against, for the runtime image
    scanelf --needed --nobanner --format '%n#p' --recursive /usr/local/lib \
      | tr ',' '\n' | sort -u \
      | while read -r lib; do [ -e "/usr/local/lib/$lib" ] || echo "so:$lib"; done \
      > /usr/local/lib/vips-runtime-deps.txt

# === Picsur ===
FROM vips_builder AS builder

RUN apk add --no-cache python3 && \
    npm install -g node-gyp node-addon-api && \
    corepack enable

WORKDIR /picsur
COPY . .

# Full install to build shared, frontend and backend
RUN pnpm install --frozen-lockfile && \
    pnpm --filter picsur-shared build && \
    pnpm --filter picsur-frontend build && \
    pnpm --filter picsur-backend build

# Keep only production dependencies, then compile sharp against our libvips
RUN rm -rf node_modules */node_modules && \
    pnpm install --frozen-lockfile --prod && \
    cd "$(dirname "$(readlink -f backend/node_modules/sharp/package.json)")" && \
    NODE_PATH="$(npm root -g)" node install/build.js && \
    cd /picsur/backend && \
    node -e "const s=require('sharp');if(!s.versions.vips||!s.format.jxl.input.buffer){throw new Error('sharp is not using the custom libvips')}console.log('sharp uses libvips', s.versions.vips)"

# Collect what the runtime needs (tar keeps pnpm's symlinks intact)
RUN mkdir -p /trimmed && \
    tar -cf - package.json pnpm-lock.yaml pnpm-workspace.yaml branding node_modules \
      shared/dist shared/package.json shared/node_modules \
      backend/dist backend/package.json backend/node_modules \
      frontend/dist frontend/package.json | tar -xf - -C /trimmed

# === Runtime ===
FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4

COPY --from=vips_builder /usr/local/lib /usr/local/lib
# libheif loads its AV1 encoder/decoder as plugins, which the scan can't see
RUN apk add --no-cache libstdc++ libheif-aom libheif-dav1d \
    $(cat /usr/local/lib/vips-runtime-deps.txt)

# Note: VIPS_BLOCK_UNTRUSTED is not set, libvips flags the JPEG XL and JPEG 2000
# loaders as untrusted and Picsur supports those formats. The loaders Picsur
# does not need are left out of the libvips build and blocked in the worker.
ENV PICSUR_PRODUCTION=true \
    NODE_ENV=production

WORKDIR /picsur
COPY --from=builder --chown=root:root /trimmed ./

# Fail the build if sharp would silently fall back to its bundled libvips
RUN cd backend && node -e "const s=require('sharp');if(!s.versions.vips||!s.format.jxl.output.buffer||!s.format.jp2.output.buffer){throw new Error('sharp cannot load the custom libvips')}console.log('runtime sharp uses libvips', s.versions.vips)"

# Do not run as root
USER node

EXPOSE 8080
CMD ["node", "backend/dist/main.js"]
