// Electron main process only. The renderer never chooses a filesystem path.
import fs from 'node:fs/promises';
import path from 'node:path';

const pad = (n, width = 2) => String(n).padStart(width, '0');
const dayOf = d => [d.getFullYear(), pad(d.getMonth()+1), pad(d.getDate())].join('-');

export class EditorLogFile {
  constructor(directory) {
    this.directory = directory;
    this.file = path.join(directory, 'Editor.log');
    this.day = null;
    this.pending = Promise.resolve();
  }

  append(records, now = new Date()) {
    const day = dayOf(now);
    let lines = '';
    for (const record of records) {
      if (typeof record?.message !== 'string') continue;
      const level = ['info','warn','error'].includes(record.level) ? record.level : 'info';
      const time = /^\d{2}:\d{2}:\d{2}\.\d{3}$/.test(record.time) ? record.time : now.toTimeString().slice(0,8);
      const message = record.message.replace(/\r\n?|\n/g, '\n    ');
      lines += `[${day} ${time}] [${level.toUpperCase()}] ${message}\n`;
    }
    if (!lines) return this.pending;
    const write = this.pending.then(async () => {
      if (this.day === null) {
        await fs.mkdir(this.directory, { recursive:true });
        try {
          this.day = dayOf((await fs.stat(this.file)).mtime);
        } catch (err) {
          if (err.code !== 'ENOENT') throw err;
        }
      }
      if (this.day && this.day !== day) await this.archive();
      await fs.appendFile(this.file, lines, 'utf8');
      this.day = day;
    });
    // Report failures to the caller, but allow later batches to retry.
    this.pending = write.catch(() => { this.day = null; });
    return write;
  }

  async archive() {
    for (let i = 0; ; i++) {
      const name = 'Editor-' + this.day + (i ? '-' + i : '') + '.log';
      const target = path.join(this.directory, name);
      try {
        await fs.access(target);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
        await fs.rename(this.file, target);
        return;
      }
    }
  }

  flush() { return this.pending; }
}
