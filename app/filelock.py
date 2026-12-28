"""对一个文件拿一把「不排队、一直拿着」的进程锁（只依赖标准库）。

两处在用：app/update_guard.py（一键更新后的启动计数）和 app/instance.py（同一个安装目录同一时间只许一个后端）。
拿到锁的进程一直拿着，进程退出或崩溃时系统自动放掉。
"""
import errno
import os


def held_elsewhere(code, windows):
    """拿锁失败的 errno 是不是「被别的进程拿着」：POSIX 是 EWOULDBLOCK/EAGAIN（个别系统 EACCES），Windows 的
    msvcrt 报 EACCES 或 EDEADLK。别的错（文件系统不支持锁）不算：当作没有锁这道保险，照常往下走——两种系统
    同一个口径（以前 Windows 上任何错都当成别的实例，这次启动不计数，也就永远不会退回）。"""
    held = (errno.EACCES, errno.EDEADLK) if windows else (errno.EWOULDBLOCK, errno.EAGAIN, errno.EACCES)
    return code in held


def try_lock(path):
    """试着拿 path 这把锁，返回 (别的进程拿着吗, 文件描述符)。

    拿到：(False, fd)，调用方把 fd 一直开着。被别的进程拿着：(True, None)。
    文件打不开（目录写不了）、锁本身出别的错（文件系统不支持）：(False, None)，调用方当作没有这道保险、照常往下走。
    描述符明确设成不可继承：不漏给 ffmpeg、pywebview、弹幕子进程。"""
    try:
        fd = os.open(str(path), os.O_RDWR | os.O_CREAT, 0o600)
    except OSError:
        return False, None
    try:
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except ImportError:               # 这个系统没有 fcntl：当作没有这道保险
        os.close(fd)
        return False, None
    except OSError as exc:
        os.close(fd)
        return held_elsewhere(exc.errno, os.name == "nt"), None
    try:
        os.set_inheritable(fd, False)
    except OSError:
        pass
    return False, fd
