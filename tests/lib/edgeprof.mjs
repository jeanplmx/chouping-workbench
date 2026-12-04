/* 浏览器临时配置的清理：杀进程树 → 等进程真退出 → 带重试地删目录
 *
 * 为什么不能「kill 完 sleep 300 再 rmSync」：Edge 的**子进程**在主进程退出后还会继续占着
 * 配置目录里的文件锁，rmSync 抛 EPERM / EBUSY，被 catch 一吃，目录就留下了（一个约 25MB）。
 * v1.0.1 之前 68 个目录、1.79GB 就是这么攒出来的。
 *
 * 用法：await cleanupEdgeProfile(proc, PROF);   —— 必须放在 process.exit() 之前
 */
import fs from 'fs';
import { spawnSync } from 'child_process';

/**
 * 关掉浏览器并删掉它的临时配置目录。
 * @param {import('child_process').ChildProcess|null} proc 浏览器进程
 * @param {string} profDir --user-data-dir 指向的目录
 * @returns {boolean} 目录是否已被删除
 */
export async function cleanupEdgeProfile(proc, profDir) {
  if (proc && proc.exitCode === null) {
    // Windows 上要连子进程一起关，否则文件锁不释放
    if (process.platform === 'win32' && proc.pid) {
      try { spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) { }
    }
    try { proc.kill(); } catch (e) { }
    // 等它真退出，锁才会松
    await new Promise((resolve) => {
      let timer = null;
      let done = false;
      const fin = () => { if (done) return; done = true; if (timer) clearTimeout(timer); resolve(); };
      timer = setTimeout(fin, 5000);
      proc.once('exit', fin);
      proc.once('error', fin);
    });
  }
  // 文件锁没释放时会 EPERM / EBUSY，靠 maxRetries 重试
  try {
    fs.rmSync(profDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    return true;
  } catch (e) {
    console.warn('⚠ 临时配置清理失败：' + profDir + '（' + e.message + '）');
    return false;
  }
}
