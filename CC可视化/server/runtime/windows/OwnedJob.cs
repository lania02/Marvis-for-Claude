// Windows-only owned-process boundary. No OpenProcess-by-PID, existing-process attach, or breakaway.
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace AgentHubRuntime {
  public sealed class JobSnapshot {
    public uint RootPid;
    public string CreationTimeFileTime;
    public string Executable;
    public bool RootExited;
    public uint ActiveProcesses;
    public uint TotalProcesses;
    public uint RootExitCode;
    public long[] MemberPids;
  }
  public sealed class OwnedJob : IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct SECURITY_ATTRIBUTES { public int length; public IntPtr descriptor; public int inherit; }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct STARTUPINFO {
      public int cb; public string reserved, desktop, title;
      public uint x, y, width, height, xChars, yChars, fill, flags;
      public short show, reserved2; public IntPtr reservedPtr, input, output, error;
    }
    [StructLayout(LayoutKind.Sequential)] struct STARTUPINFOEX { public STARTUPINFO info; public IntPtr attributes; }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr process, thread; public uint pid, tid; }
    [StructLayout(LayoutKind.Sequential)] struct BASIC_LIMIT {
      public long processTime, jobTime; public uint flags;
      public UIntPtr minWorking, maxWorking; public uint activeLimit; public UIntPtr affinity; public uint priority, scheduling;
    }
    [StructLayout(LayoutKind.Sequential)] struct IO_COUNTERS { public ulong readOps, writeOps, otherOps, readBytes, writeBytes, otherBytes; }
    [StructLayout(LayoutKind.Sequential)] struct EXTENDED_LIMIT {
      public BASIC_LIMIT basic; public IO_COUNTERS io;
      public UIntPtr processMemory, jobMemory, peakProcessMemory, peakJobMemory;
    }
    [StructLayout(LayoutKind.Sequential)] struct ACCOUNTING {
      public long user, kernel, periodUser, periodKernel; public uint faults, total, active, terminated;
    }
    [StructLayout(LayoutKind.Sequential)] struct FILETIME { public uint low, high; }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObjectW(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref EXTENDED_LIMIT info, uint size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job, int kind, out ACCOUNTING info, uint size, IntPtr returned);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job, int kind, IntPtr info, uint size, IntPtr returned);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetProcessTimes(IntPtr process, out FILETIME created, out FILETIME exit, out FILETIME kernel, out FILETIME user);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder path, ref uint size);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CreateProcessW(string executable, StringBuilder command, IntPtr processSecurity, IntPtr threadSecurity,
      bool inherit, uint flags, IntPtr environment, string cwd, ref STARTUPINFOEX startup, out PROCESS_INFORMATION pi);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, uint flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateFileW(string name, uint access, uint sharing, ref SECURITY_ATTRIBUTES security, uint mode, uint flags, IntPtr template);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

    IntPtr job, process;
    uint rootPid;
    string createdAt, image;
    bool disposed;
    static void Check(bool success, string api) { if (!success) throw new Win32Exception(Marshal.GetLastWin32Error(), api); }
    static string Quote(string arg) {
      if (arg == null || arg.IndexOf('\0') >= 0) throw new ArgumentException("Invalid argument");
      StringBuilder b = new StringBuilder("\""); int slashes = 0;
      foreach (char c in arg) {
        if (c == '\\') { slashes++; continue; }
        if (c == '"') b.Append('\\', slashes * 2 + 1); else b.Append('\\', slashes);
        slashes = 0; b.Append(c);
      }
      b.Append('\\', slashes * 2); b.Append('"'); return b.ToString();
    }
    public OwnedJob(string executable, string[] args, string cwd) {
      IntPtr input = IntPtr.Zero, output = IntPtr.Zero, attributes = IntPtr.Zero, handles = IntPtr.Zero;
      PROCESS_INFORMATION pi = new PROCESS_INFORMATION(); bool assigned = false, initialized = false;
      try {
        job = CreateJobObjectW(IntPtr.Zero, null); Check(job != IntPtr.Zero, "CreateJobObject");
        EXTENDED_LIMIT limit = new EXTENDED_LIMIT(); limit.basic.flags = 0x2000; // KILL_ON_JOB_CLOSE, never BREAKAWAY_OK
        Check(SetInformationJobObject(job, 9, ref limit, (uint)Marshal.SizeOf(typeof(EXTENDED_LIMIT))), "SetInformationJobObject");
        SECURITY_ATTRIBUTES sa = new SECURITY_ATTRIBUTES(); sa.length = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES)); sa.inherit = 1;
        input = CreateFileW("NUL", 0x80000000, 3, ref sa, 3, 0, IntPtr.Zero);
        output = CreateFileW("NUL", 0x40000000, 3, ref sa, 3, 0, IntPtr.Zero);
        Check(input != new IntPtr(-1) && output != new IntPtr(-1), "CreateFile(NUL)");
        IntPtr size = IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
        attributes = Marshal.AllocHGlobal(size);
        Check(InitializeProcThreadAttributeList(attributes, 1, 0, ref size), "InitializeProcThreadAttributeList"); initialized = true;
        handles = Marshal.AllocHGlobal(IntPtr.Size * 2); Marshal.WriteIntPtr(handles, 0, input); Marshal.WriteIntPtr(handles, IntPtr.Size, output);
        // Only NUL handles are inherited: never the job, supervisor protocol pipes or other user handles.
        Check(UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x20002), handles, new IntPtr(IntPtr.Size * 2), IntPtr.Zero, IntPtr.Zero), "HandleWhitelist");
        STARTUPINFOEX startup = new STARTUPINFOEX(); startup.info.cb = Marshal.SizeOf(typeof(STARTUPINFOEX));
        startup.info.flags = 0x100; startup.info.input = input; startup.info.output = output; startup.info.error = output; startup.attributes = attributes;
        StringBuilder command = new StringBuilder(Quote(executable)); foreach (string arg in args) command.Append(' ').Append(Quote(arg));
        if (command.Length >= 30000) throw new ArgumentException("Command too long");
        Check(CreateProcessW(executable, command, IntPtr.Zero, IntPtr.Zero, true, 0x08000000 | 0x00080000 | 0x00000004,
          IntPtr.Zero, cwd, ref startup, out pi), "CreateProcess(suspended)");
        process = pi.process; rootPid = pi.pid;
        // No application instruction runs until the process is inside this owned job.
        Check(AssignProcessToJobObject(job, process), "AssignProcessToJobObject"); assigned = true;
        FILETIME ct, et, kt, ut; Check(GetProcessTimes(process, out ct, out et, out kt, out ut), "GetProcessTimes");
        createdAt = (((ulong)ct.high << 32) | ct.low).ToString();
        uint capacity = 32768; StringBuilder actual = new StringBuilder((int)capacity);
        Check(QueryFullProcessImageNameW(process, 0, actual, ref capacity), "QueryFullProcessImageName"); image = actual.ToString();
        if (!String.Equals(image, executable, StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("Executable identity mismatch");
        Check(ResumeThread(pi.thread) != 0xffffffff, "ResumeThread");
      } catch {
        // Exactly the process HANDLE we just created; never a PID that could have been reused.
        if (!assigned && pi.process != IntPtr.Zero) TerminateProcess(pi.process, 126);
        Dispose(); throw;
      } finally {
        if (pi.thread != IntPtr.Zero) CloseHandle(pi.thread);
        if (initialized) DeleteProcThreadAttributeList(attributes);
        if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes);
        if (handles != IntPtr.Zero) Marshal.FreeHGlobal(handles);
        if (input != IntPtr.Zero && input != new IntPtr(-1)) CloseHandle(input);
        if (output != IntPtr.Zero && output != new IntPtr(-1)) CloseHandle(output);
      }
    }
    long[] Members() {
      // Membership is diagnostic only: these PIDs are never used to open or terminate a process.
      for (int capacity = 32; capacity <= 4096; capacity *= 2) {
        int size = 8 + capacity * IntPtr.Size; IntPtr buffer = Marshal.AllocHGlobal(size);
        try {
          if (!QueryInformationJobObject(job, 3, buffer, (uint)size, IntPtr.Zero)) {
            int error = Marshal.GetLastWin32Error();
            if (error == 234) continue; // ERROR_MORE_DATA: retry with a bounded larger buffer
            throw new Win32Exception(error, "QueryJobMembers");
          }
          int assigned = Marshal.ReadInt32(buffer, 0), count = Marshal.ReadInt32(buffer, 4);
          if (assigned > count) continue;
          if (count < 0 || count > capacity) throw new InvalidOperationException("Invalid job member list");
          long[] result = new long[count];
          for (int i = 0; i < count; i++) result[i] = Marshal.ReadIntPtr(buffer, 8 + i * IntPtr.Size).ToInt64();
          return result;
        } finally { Marshal.FreeHGlobal(buffer); }
      }
      throw new InvalidOperationException("Job member observation exceeds bounded capacity");
    }
    public JobSnapshot Observe() {
      if (disposed) throw new ObjectDisposedException("OwnedJob");
      ACCOUNTING a; Check(QueryInformationJobObject(job, 1, out a, (uint)Marshal.SizeOf(typeof(ACCOUNTING)), IntPtr.Zero), "QueryInformationJobObject");
      uint wait = WaitForSingleObject(process, 0); Check(wait == 0 || wait == 258, "WaitForSingleObject");
      uint exitCode; Check(GetExitCodeProcess(process, out exitCode), "GetExitCodeProcess");
      return new JobSnapshot { RootPid = rootPid, CreationTimeFileTime = createdAt, Executable = image,
        RootExited = wait == 0, RootExitCode = exitCode, ActiveProcesses = a.active, TotalProcesses = a.total, MemberPids = Members() };
    }
    public JobSnapshot Stop() {
      if (disposed) throw new ObjectDisposedException("OwnedJob");
      Check(TerminateJobObject(job, 125), "TerminateJobObject");
      var timer = System.Diagnostics.Stopwatch.StartNew(); JobSnapshot s;
      do { s = Observe(); if (s.ActiveProcesses == 0 && s.RootExited && s.MemberPids.Length == 0) return s; Thread.Sleep(10); } while (timer.ElapsedMilliseconds < 5000);
      return s; // a stop request is NOT a successful stop observation
    }
    public void Dispose() {
      if (disposed) return; disposed = true;
      if (job != IntPtr.Zero) { CloseHandle(job); job = IntPtr.Zero; }
      if (process != IntPtr.Zero) { CloseHandle(process); process = IntPtr.Zero; }
    }
  }
}
