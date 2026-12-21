# Deploy Delima

Delima serves a browser client. Your Matrix homeserver handles accounts, sync, room state, and media storage. The browser connects directly to the homeserver and to optional services such as GIPHY or Element Call. The Delima container needs no account database or volume.

## Build and start the container

From the repository root, build the default image and start it on a loopback port.

```sh
docker build -t delima-client:local .
docker run --rm -d --name delima -p 127.0.0.1:3308:3000 delima-client:local
```

Open [http://localhost:3308](http://localhost:3308). Enter your Matrix account address or homeserver to sign in. To add a standalone Element Call deployment, rebuild with its public origin.

```sh
docker build --build-arg NEXT_PUBLIC_DELIMA_ELEMENT_CALL_URL=https://call.example.org -t delima-client:local .
```

Check startup with `docker ps --filter name=delima` and inspect errors with `docker logs delima`. The health check tests the Delima HTTP server. Sign in to verify Matrix connectivity separately. [Docker run reference](https://docs.docker.com/reference/cli/docker/container/run/)

## GIF search

Each person enters their own GIPHY web API key under **Settings → API keys**. Delima keeps it in memory for the current session and sends it directly to GIPHY. If an older deployment used a shared key, recreate the container without the old GIPHY environment variable or env file and rotate that key in the GIPHY dashboard.

## HTTPS and self-hosted Matrix

- For shared use, serve Delima through an HTTPS reverse proxy at a stable origin. Keep the loopback port mapping when the proxy runs on the same host. Use the service’s internal Docker network address when the proxy runs in a separate container on that network.
- Enter the full Matrix ID when the account domain delegates discovery. If sign-in options fail to load, enter the actual HTTPS homeserver origin in **Server address**. Check the account domain’s `/.well-known/matrix/client` response, the advertised homeserver’s `/_matrix/client/versions` endpoint, and browser access to both.
- Enable the sign-in method advertised by the homeserver. **Continue in browser** uses Matrix OAuth and requires an HTTPS Delima origin. On HTTP localhost, choose legacy SSO or password sign-in if your homeserver offers it. Check that the homeserver and OAuth issuer allow the required browser requests through CORS.
- Use the same URL scheme, hostname, and port after upgrading. The browser stores Delima sessions, drafts, history indexes, and SDK device data under that origin.
- Configure TURN for direct calls across different networks. For group calls, configure MatrixRTC on the homeserver. A standalone Element Call origin is optional. The setup and verification steps are in [Calling from Delima](CALLING.md).

For configured sign-in options and daily workflows, see [Using Delima](USAGE.md).
