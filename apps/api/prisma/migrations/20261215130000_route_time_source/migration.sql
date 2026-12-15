-- Where each route's journey time came from: Google Maps ('GOOGLE') or distance at 80 km/h ('SPEED').
ALTER TABLE "routes" ADD COLUMN "durationSource" TEXT NOT NULL DEFAULT 'SPEED';
