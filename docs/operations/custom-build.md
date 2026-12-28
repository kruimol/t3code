# Run this fork as your server

For a Linux host where T3 Code already runs as the `t3` systemd user service on port 3773. Run these
commands over SSH, not from a T3 Code thread: they stop the server that runs the thread.

## First switch

```sh
# 1. Tools and build
curl -fsSL https://vite.plus | bash && . ~/.config/vite-plus/env
cd ~/t3code && vp i && vp run --filter t3 build

# 2. Point the service at the build
mkdir -p ~/.config/systemd/user/t3.service.d
cat > ~/.config/systemd/user/t3.service.d/custom.conf <<'UNIT'
[Service]
ExecStart=
ExecStart=/usr/bin/node %h/t3code/apps/server/dist/bin.mjs serve --host :: --port 3773
UNIT

# 3. Stop, back up the data, start
systemctl --user stop t3
cp -a ~/.t3/userdata ~/t3-userdata-backup-$(date +%F-%H%M)
systemctl --user daemon-reload && systemctl --user start t3
systemctl --user status t3
```

## After a code change

Stop first: a running server loads files from `dist` that the build replaces.

```sh
cd ~/t3code && vp i
systemctl --user stop t3 && vp run --filter t3 build; systemctl --user start t3
```

## Show your changes in the Windows app

The desktop app ships its own screens. Its version must match the release this fork is based on. After
a build on the server, pack the screens there:

```sh
tar -czf ~/t3-web.tgz --exclude='*.map' -C ~/t3code/apps/web/dist .
```

Then in PowerShell on the PC, with your server's address:

```powershell
$dir = "$HOME\t3-web"
scp ubuntu@SERVER:t3-web.tgz "$env:TEMP"
mkdir $dir -Force | Out-Null
tar -xzf "$env:TEMP\t3-web.tgz" -C $dir
```

Once per PC: press **Alt** in the app, choose **View → Use Custom Frontend…** and pick that folder.
**View → Restore Bundled Frontend** goes back. See [custom frontends](../user/custom-frontends.md).

## Reach every machine from your phone

This server is the hub: your devices pair with it once, and it hands them the machines it links to.

1. Pair the phone with this server, using its NetBird address.
2. Turn on **Settings → Sharing & access → Share linked machines** for this server.
3. Link each machine with Full access, as described below. It shows up on the phone within five
   minutes, or when you reopen the app.

NetBird must let the phone and this server reach port 3773 on every machine. T3 Code only links over
plain `http` when the address belongs to this server's own NetBird network (interface `wt0`), so use
a machine's NetBird IP address, not its name. Agents with Full access on this server can use every
machine it links to with Full access. A link that nobody uses for 30 days expires.

Both the hub and the app on the phone need this fork. The machines you link can run the official
version.

### Add an Ubuntu server

Connect the new server to NetBird, download the `cli-linux-x64` build (see below), and run this here,
over SSH:

```sh
unzip cli-linux-x64.zip
~/t3code/scripts/add-server.sh ubuntu@NEW-SERVER t3-0.1.18-linux-x64.tar.gz
```

It installs T3 Code as a background service that listens on the NetBird address only, and links it.
Sign in to the coding agents on that server afterwards. Run the same command with a newer archive to
update it; that restarts T3 Code there and stops running agents.

### Add a PC

On the PC, turn on network access and create a pairing link in **Settings → Sharing & access**. Then
run this here, with the PC's NetBird address and the code after `token=`:

```sh
node ~/t3code/apps/server/dist/bin.mjs environment link http://PC-ADDRESS:3773 --pairing-code CODE --access full-access
```

On Windows, allow T3 Code through the firewall when it asks. On NixOS, open the port for NetBird only:

```nix
networking.firewall.interfaces.wt0.allowedTCPPorts = [ 3773 ];
```

Windows and NixOS on the same PC are two machines: link each while it is running.

## Build the server archive and the Windows app

GitHub builds both (`.github/workflows/fork-builds.yml`). Push your commits, then a new tag that names
the release this fork is based on:

```sh
git tag fork-v0.1.18-1 && git push origin fork-v0.1.18-1
```

When the run in the **Actions** tab is done, download these under **Artifacts**:

- `cli-linux-x64`: the archive for `add-server.sh`.
- `desktop-win-x64`: the Windows installer. It isn't signed, so Windows warns before it runs. It
  installs over the official app and keeps its data. It doesn't update itself.

For NixOS, keep building from this repository as you do now. Don't publish these builds as releases;
see [TRADEMARK.md](../../TRADEMARK.md).

## Build the Android app

GitHub builds the APK (`.github/workflows/fork-android-apk.yml`). It installs as **T3 Code Preview**,
next to the official app. It gets no push notifications and can't use T3 Connect: pair it with your
server's NetBird or Tailscale address.

Once, create a signing key and store it as repository secrets. Run this in a terminal, not in a T3
Code thread, and choose a password when asked:

```sh
openssl req -x509 -newkey rsa:4096 -sha256 -days 10000 -nodes -subj /CN=t3code -keyout - |
  openssl pkcs12 -export -name t3code -out ~/t3code-android.p12
chmod 600 ~/t3code-android.p12
base64 -w0 ~/t3code-android.p12 | gh secret set ANDROID_KEYSTORE --repo OWNER/t3code
gh secret set ANDROID_KEYSTORE_PASSWORD --repo OWNER/t3code
```

Keep a copy of the file and its password somewhere safe. Android only updates an app signed with the
same key; without it you must uninstall first and pair again. Forks start with Actions off, so also
turn them on in the fork's **Actions** tab.

For each build, push your commits, then a new `android-*` tag:

```sh
git tag android-1 && git push origin android-1
```

When the run in the **Actions** tab is done, open it on the phone while signed in to GitHub, download
`t3code-fork.apk` under **Artifacts**, and open it. Android asks once to allow installs from the
browser. The repository is public, so any signed-in GitHub user can download the APK; it holds no
server address or login.

## Take a new upstream release

Don't use the **Update** button for this server: it installs the official build, which the service
no longer runs. With your changes committed:

```sh
cd ~/t3code && git fetch upstream tag v0.1.19 --no-tags && git rebase v0.1.19
```

Back up `~/.t3/userdata` as above, then build as after a code change.

## Back to the official server

```sh
rm ~/.config/systemd/user/t3.service.d/custom.conf
systemctl --user daemon-reload && systemctl --user restart t3
```

A newer build can change the database in ways an older server can't read. If the official server
doesn't start, stop it and restore the backup, or update it with `t3 update`.
