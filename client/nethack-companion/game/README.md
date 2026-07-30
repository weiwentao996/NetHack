# Managed NetHack runtime

The desktop client creates a platform-specific runtime directory here when
“导入到客户端” is used:

```text
game/<goos>-<goarch>/nethackdir/
```

It contains the NetHack executable, a data library (`nhdat` on Unix or a
versioned name such as `nhdat500` on Windows), platform configuration files
(`sysconf` on Unix or the official `*.template` files on Windows), save
directory, and other files required by the selected distribution. Runtime
files and player saves are intentionally ignored by Git.
