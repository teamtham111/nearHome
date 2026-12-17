# Cloud Run Job image: the measurement job plus a bundled OSRM (Singapore) running on localhost.
FROM osrm/osrm-backend@sha256:af5d4a83fb90086a43b1ae2ca22872e6768766ad5fcbb07a29ff90ec644ee409 AS osrm

FROM python:3.12-slim-bookworm
COPY --from=osrm /usr/local/bin/osrm-routed /usr/local/bin/osrm-routed
# osrm-routed is built for Debian 9: ship its older shared libraries beside it, used only for that process.
COPY --from=osrm /usr/lib/x86_64-linux-gnu/libboost_program_options.so.1.62.0 \
     /usr/lib/x86_64-linux-gnu/libboost_regex.so.1.62.0 \
     /usr/lib/x86_64-linux-gnu/libboost_date_time.so.1.62.0 \
     /usr/lib/x86_64-linux-gnu/libboost_chrono.so.1.62.0 \
     /usr/lib/x86_64-linux-gnu/libboost_filesystem.so.1.62.0 \
     /usr/lib/x86_64-linux-gnu/libboost_iostreams.so.1.62.0 \
     /usr/lib/x86_64-linux-gnu/libboost_thread.so.1.62.0 \
     /usr/lib/x86_64-linux-gnu/libboost_system.so.1.62.0 \
     /usr/lib/x86_64-linux-gnu/libtbb.so.2 \
     /usr/lib/x86_64-linux-gnu/libtbbmalloc.so.2 \
     /usr/lib/x86_64-linux-gnu/libicudata.so.57 \
     /usr/lib/x86_64-linux-gnu/libicui18n.so.57 \
     /usr/lib/x86_64-linux-gnu/libicuuc.so.57 \
     /usr/lib/x86_64-linux-gnu/libatomic.so.1 \
     /opt/osrm-lib/
COPY requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt
COPY osrm/ /osrm/
COPY data_pipeline/ /app/data_pipeline/
COPY apps/ /app/apps/
COPY entrypoint.sh /entrypoint.sh
WORKDIR /app/apps/api
ENV PYTHONPATH=/app/apps/api PYTHONUNBUFFERED=1 DEMO_MODE=false APP_ENV=development
ENTRYPOINT ["/bin/sh", "/entrypoint.sh"]
