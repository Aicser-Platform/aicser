"""Kernel sandbox for a child process that runs code nobody reviewed (model-written analysis).

Needs no privileges and no extra container: Landlock (Linux 5.13+) leaves only the files named here, and a seccomp
filter removes sockets, starting programs, signals to others, tracing, and the calls that could undo either. Once
locked it can't be unlocked. ``lock`` raises when the kernel can't enforce it: the caller must then not run the code.

This file is read and executed by the sandboxed worker itself, before anything else is imported, so it uses only the
standard library and imports nothing of Aicser.
"""

import ctypes
import os
import platform
import struct


class SandboxUnavailable(RuntimeError):
    pass


_PR_SET_NO_NEW_PRIVS, _PR_SET_DUMPABLE, _PR_SET_SECCOMP = 38, 4, 22
_LANDLOCK = (444, 445, 446)  # create_ruleset, add_rule, restrict_self: the same numbers on every architecture
_READ = (1 << 0) | (1 << 2) | (1 << 3)  # execute (shared libraries), read file, read directory
_ALL_FS = {1: (1 << 13) - 1, 2: (1 << 14) - 1, 3: (1 << 15) - 1, 4: (1 << 15) - 1}
_WRITE_DIR = _READ | (1 << 1) | (1 << 5) | (1 << 8)  # write, remove file, make file
_FILE_ACCESS = (1 << 0) | (1 << 1) | (1 << 2) | (1 << 14) | (1 << 15)  # what a rule on one file may hold
_NET_TCP = (1 << 0) | (1 << 1)  # bind, connect (ABI 4+)
_SCOPED = (1 << 0) | (1 << 1)  # abstract unix sockets, signals (ABI 6+)

# Refused outright, by architecture: network, starting programs, reaching other processes, and kernel interfaces
# that get around a filter (io_uring, bpf, userfaultfd, mounts, namespaces, keyrings, opening by handle).
_DENY = {
    "x86_64": (41, 42, 43, 44, 46, 49, 50, 53, 288, 307,  # socket … accept4, sendmmsg
               57, 58, 59, 322,  # fork, vfork, execve, execveat
               62, 200, 129, 297, 101, 310, 311, 312, 424, 434, 438,  # kill, tkill, sigqueue, ptrace, process_vm, kcmp, pidfd
               425, 426, 427, 321, 323, 298, 248, 249, 250, 272, 308, 303, 304, 155, 161, 165, 166,
               428, 429, 430, 431, 432, 433, 442, 251, 141, 142, 144, 203, 256, 279, 317),
    "aarch64": (198, 199, 200, 201, 202, 203, 206, 211, 242, 269, 221, 281,
                129, 130, 138, 240, 117, 270, 271, 272, 424, 434, 438,
                425, 426, 427, 280, 282, 241, 217, 218, 219, 97, 268, 264, 265, 41, 51, 40, 39,
                428, 429, 430, 431, 432, 433, 442, 30, 140, 118, 119, 122, 238, 239, 277),
}
_AUDIT_ARCH = {"x86_64": 0xC000003E, "aarch64": 0xC00000B7}
_CLONE = {"x86_64": 56, "aarch64": 220}
_PRLIMIT = {"x86_64": 302, "aarch64": 261}
_TGKILL = {"x86_64": 234, "aarch64": 131}
_CLONE3, _CLONE_THREAD = 435, 0x10000


def _libc():
    return ctypes.CDLL(None, use_errno=True)


def _call(libc, *args):
    out = libc.syscall(*args)
    if out < 0:
        raise SandboxUnavailable(f"the kernel refused ({os.strerror(ctypes.get_errno())})")
    return out


def hide_memory() -> bool:
    """Make this process's environment and memory unreadable to other processes of the same user (/proc, ptrace)."""
    try:
        return _libc().prctl(_PR_SET_DUMPABLE, 0, 0, 0, 0) == 0
    except Exception:  # noqa: BLE001 - not Linux
        return False


def landlock_abi() -> int:
    """0: this kernel (or container runtime) has no Landlock."""
    try:
        return max(0, _libc().syscall(_LANDLOCK[0], None, ctypes.c_size_t(0), 1))
    except Exception:  # noqa: BLE001 - not Linux
        return 0


def _landlock(libc, read, write, *, ports=(), scoped=_SCOPED, write_access=_WRITE_DIR) -> None:
    """Leave this process ``read`` and ``write`` paths and outgoing TCP to ``ports``."""
    abi = landlock_abi()
    if abi < 1:
        raise SandboxUnavailable("this kernel has no Landlock (Linux 5.13 or later is needed)")
    fs = _ALL_FS.get(abi, (1 << 16) - 1)
    attr = struct.pack("=QQQ", fs, _NET_TCP if abi >= 4 else 0, scoped if abi >= 6 else 0)
    size = 24 if abi >= 6 else 16 if abi >= 4 else 8
    ruleset = _call(libc, _LANDLOCK[0], attr, ctypes.c_size_t(size), 0)
    for paths, access in ((read, _READ), (write, write_access)):
        for path in paths:
            try:
                fd = os.open(path, os.O_PATH | os.O_CLOEXEC)
            except OSError:
                continue
            allowed = (access if os.path.isdir(path) else access & _FILE_ACCESS) & fs
            _call(libc, _LANDLOCK[1], ruleset, 1, struct.pack("=Qi", allowed, fd), 0)
            os.close(fd)
    if abi >= 4:
        for port in ports:
            _call(libc, _LANDLOCK[1], ruleset, 2, struct.pack("=QQ", 1 << 1, port), 0)
    _call(libc, _LANDLOCK[2], ruleset, 0)
    os.close(ruleset)


def _filter(machine):
    """A classic BPF program: wrong architecture → kill; refused calls → EPERM; the rest → allow."""
    allow, eperm, enosys, kill = 0x7FFF0000, 0x00050000 | 1, 0x00050000 | 38, 0x80000000

    def op(code, jt, jf, k):
        return struct.pack("=HBBI", code, jt, jf, k)

    load, jeq, jset, ret = 0x20, 0x15, 0x45, 0x06
    prog = [op(load, 0, 0, 4), op(jeq, 1, 0, _AUDIT_ARCH[machine]), op(ret, 0, 0, kill), op(load, 0, 0, 0)]
    if machine == "x86_64":  # the x32 twin of every call
        prog += [op(0x35, 0, 1, 0x40000000), op(ret, 0, 0, eperm)]
    for nr in sorted(set(_DENY[machine])):
        prog += [op(jeq, 0, 1, nr), op(ret, 0, 0, eperm)]
    # clone3 hides its flags behind a pointer: not there, so libc uses clone, which may only make threads.
    prog += [op(jeq, 0, 1, _CLONE3), op(ret, 0, 0, enosys)]
    prog += [op(jeq, 0, 3, _CLONE[machine]), op(load, 0, 0, 16), op(jset, 1, 0, _CLONE_THREAD), op(ret, 0, 0, eperm),
             op(load, 0, 0, 0)]
    # limits and signals of itself only
    prog += [op(jeq, 0, 3, _PRLIMIT[machine]), op(load, 0, 0, 16), op(jeq, 1, 0, 0), op(ret, 0, 0, eperm), op(load, 0, 0, 0)]
    prog += [op(jeq, 0, 3, _TGKILL[machine]), op(load, 0, 0, 16), op(jeq, 1, 0, os.getpid()), op(ret, 0, 0, eperm),
             op(load, 0, 0, 0)]
    prog.append(op(ret, 0, 0, allow))
    return b"".join(prog), len(prog)


def lock(read, write) -> None:
    """Confine this process, for good. Call it before any thread starts: ``read`` and ``write`` are the only paths left."""
    machine = platform.machine()
    if machine not in _DENY:
        raise SandboxUnavailable(f"not supported on {machine}")
    libc = _libc()
    hide_memory()
    if libc.prctl(_PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0:
        raise SandboxUnavailable("the kernel refused no_new_privs")
    _landlock(libc, read, write)
    code, count = _filter(machine)
    buf = ctypes.create_string_buffer(code, len(code))
    prog = ctypes.create_string_buffer(struct.pack("@HP", count, ctypes.addressof(buf)))
    if libc.prctl(_PR_SET_SECCOMP, 2, prog, 0, 0) != 0:
        raise SandboxUnavailable("the kernel refused the system call filter")


def browser(argv) -> None:
    """Become Chromium, confined: ``browser <ports> <program> <its arguments…>``. Files: the system's, its own program and
    its profile folder. Other processes can't be traced or signalled. (Its many processes need fork, sockets and /proc, so
    there is no call filter; a process in a Landlock domain can't read another's memory or environment in /proc.)"""
    ports, program, args = [int(p) for p in argv[0].split(",")], argv[1], argv[2:]
    profile = next((a.split("=", 1)[1] for a in args if a.startswith("--user-data-dir=")), None)
    libc = _libc()
    if profile and libc.prctl(_PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) == 0:
        os.makedirs(profile, exist_ok=True)
        home = os.path.join(profile, "aicser-home")
        os.makedirs(home, exist_ok=True)
        os.environ.update(HOME=home, TMPDIR=home, XDG_CACHE_HOME=home, XDG_CONFIG_HOME=home)
        _landlock(libc, ["/usr", "/lib", "/lib64", "/bin", "/sbin", "/etc/fonts", "/etc/ld.so.cache", "/etc/localtime",
                         "/etc/hosts", "/etc/resolv.conf", "/etc/nsswitch.conf", "/etc/ssl", "/etc/passwd", "/etc/group",
                         "/var/cache/fontconfig", "/proc", "/sys", "/dev", os.path.dirname(program)],
                  [profile, "/dev/null", "/dev/shm"], ports=ports, scoped=1 << 1, write_access=(1 << 16) - 1)
    os.execv(program, [program, *args])


if __name__ == "__main__":
    import sys

    if sys.argv[1] == "browser":
        browser(sys.argv[2:])
