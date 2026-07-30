# Managed NetHack runtime

The desktop client creates a platform-specific runtime directory here when
“导入到客户端” is used:

```text
game/<goos>-<goarch>/nethackdir/
```

It contains the NetHack executable, `nhdat`, `sysconf`, save directory, and
other files required by the selected distribution. Runtime files and player
saves are intentionally ignored by Git.
