# Installing KinoWriter

## Windows 10 and 11

1. Run `KinoWriter_1.0.0_x64_en-US.msi`.
2. The test build is not code-signed, so Windows may say **"Windows protected your PC"**. Choose **More info**, then **Run anyway**. The permission prompt will say "Unknown publisher".
3. Start KinoWriter from the Start menu.

Only run an installer you got from the person or project you trust. To check yours, run `Get-FileHash <file>` in PowerShell and compare it with the hash you were given.

If your antivirus blocks or quarantines the file, do not add an exception. Report the detection name to the project.

The installer needs the Microsoft WebView2 runtime. Windows 11 has it; on older systems the installer downloads it from Microsoft.

Uninstall from **Settings > Apps**.

## macOS (untested)

1. Open the `.dmg` and drag KinoWriter to Applications.
2. The build is not notarised by Apple, so macOS will refuse the first launch. Open **System Settings > Privacy & Security** and choose **Open Anyway**. If it says the app is damaged, run `xattr -cr /Applications/KinoWriter.app` in Terminal and open it again.

## Linux (untested)

- `.AppImage`: make it executable (`chmod +x KinoWriter*.AppImage`) and run it. Ubuntu 24.04 needs `sudo apt install libfuse2t64` first.
- `.deb`: `sudo apt install ./KinoWriter*.deb`
- `.rpm`: `sudo dnf install ./KinoWriter*.rpm`

## Where your work is kept

| System | Folder |
|---|---|
| Windows | `%APPDATA%\org.kinowriter.desktop` |
| macOS | `~/Library/Application Support/org.kinowriter.desktop` |
| Linux | `~/.local/share/org.kinowriter.desktop` |

Scripts are in `library/<project>/<script>.kwr`. Uninstalling does not remove them. Back this folder up, or set **Tools > Backup folder**.
