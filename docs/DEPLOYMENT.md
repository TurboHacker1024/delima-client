# Deploy Delima

Delima serves a browser client. Your Matrix homeserver handles accounts, sync, room state, and media storage. The browser connects directly to the homeserver and to optional services such as GIPHY or Element Call. The Delima container needs no account database or volume.

## Build and start the container

From the repository root, build the default image and start it on a loopback port.

```sh
docker build -t delima-client:local .
docker run --rm -d --name delima -p 127.0.0.1:3308:3000 delima-client:local
```

Open [http://localhost:3308](http://localhost:3308). To prefill a self-hosted server or add a standalone Element Call deployment, rebuild with the corresponding public origins. The first is a sign-in convenience and users can still choose another homeserver.

```sh
docker build --build-arg NEXT_PUBLIC_DELIMA_DEFAULT_SERVER=https://matrix.example.org --build-arg NEXT_PUBLIC_DELIMA_ELEMENT_CALL_URL=https://call.example.org -t delima-client:local .
```

Check startup with `docker ps --filter name=delima` and inspect errors with `docker logs delima`. The health check tests the Delima HTTP server. Sign in to verify Matrix connectivity separately. [Docker run reference](https://docs.docker.com/reference/cli/docker/container/run/)

## Enable popular GIFs and search

Create a GIPHY web API key and put it in an ignored `.env.docker` file beside the Dockerfile. Replace the placeholder with your key.

```dotenv
DELIMA_GIPHY_API_KEY=replace-with-your-giphy-web-key
```

If the example container is running, stop it with `docker stop delima`. Then start it on the same port with the runtime environment file.

```sh
docker run --rm -d --name delima --env-file .env.docker -p 127.0.0.1:3308:3000 delima-client:local
```

All visitors share the configured key and its quota. Delima sends the key to browsers because they request GIFs directly from GIPHY. Use a key intended for browser access and keep the value out of Git, the Docker build context, and image layers. To change it, update the runtime file and recreate the container. For development, set the same variable in `.env.local` and restart the dev server. [GIPHY API documentation](https://developers.giphy.com/docs/api/)

## HTTPS and self-hosted Matrix

- For shared use, serve Delima through an HTTPS reverse proxy at a stable origin. Keep the loopback port mapping when the proxy runs on the same host. Use the service’s internal Docker network address when the proxy runs in a separate container on that network.
- Enter the full Matrix ID when the account domain delegates discovery. If sign-in options fail to load, enter the actual HTTPS homeserver origin in **Server address**. Check the account domain’s `/.well-known/matrix/client` response, the advertised homeserver’s `/_matrix/client/versions` endpoint, and browser access to both.
- Enable the sign-in method advertised by the homeserver. **Continue in browser** uses Matrix OAuth and requires an HTTPS Delima origin. On HTTP localhost, choose legacy SSO or password sign-in if your homeserver offers it. Check that the homeserver and OAuth issuer allow the required browser requests through CORS.
- Use the same URL scheme, hostname, and port after upgrading. The browser stores Delima sessions, drafts, history indexes, and SDK device data under that origin.
- Configure TURN for direct calls across different networks. For group calls, configure MatrixRTC on the homeserver. A standalone Element Call origin is optional. The setup and verification steps are in [Calling from Delima](CALLING.md).

For configured sign-in options and daily workflows, see [Using Delima](USAGE.md).
