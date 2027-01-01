using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using ApiInformation = Windows.Foundation.Metadata.ApiInformation;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;

namespace PptBridge
{
    /// <summary>
    /// Cursor-free Windows.Graphics.Capture fallback rendering into a parked mirror window's DXGI swap chain.
    /// Adapted from .superpowers/cursor-spike/helper/Wgc.cs.
    /// </summary>
    sealed unsafe class WgcMirror : IDisposable
    {
        [ComImport, Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IGraphicsCaptureItemInterop
        {
            IntPtr CreateForWindow(IntPtr hwnd, ref Guid iid);
        }

        [ComImport, Guid("A9B3D012-3DF2-4EE3-B8D1-8695F457D3C1"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IDirect3DDxgiInterfaceAccess
        {
            IntPtr GetInterface(ref Guid iid);
        }

        [DllImport("d3d11.dll")]
        static extern int D3D11CreateDevice(
            IntPtr adapter, int driverType, IntPtr software, uint flags,
            IntPtr featureLevels, uint featureLevelCount, uint sdkVersion,
            out IntPtr device, out int featureLevel, out IntPtr context);

        [DllImport("d3d11.dll")]
        static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgiDevice, out IntPtr graphicsDevice);

        [StructLayout(LayoutKind.Sequential)]
        struct DXGI_SWAP_CHAIN_DESC1
        {
            public uint Width, Height, Format;
            public int Stereo;
            public uint SampleCount, SampleQuality, BufferUsage, BufferCount, Scaling, SwapEffect, AlphaMode, Flags;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct D3D11_BOX
        {
            public uint Left, Top, Front, Right, Bottom, Back;
        }

        [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int GetParentFn(IntPtr self, out IntPtr res);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int GetParentIidFn(IntPtr self, ref Guid iid, out IntPtr res);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int GetBufferFn(IntPtr self, uint buffer, ref Guid iid, out IntPtr surface);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int CreateSwapChainFn(IntPtr self, IntPtr device, IntPtr hwnd, ref DXGI_SWAP_CHAIN_DESC1 desc, IntPtr fs, IntPtr restrict, out IntPtr swapChain);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int PresentFn(IntPtr self, uint syncInterval, uint flags);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int ResizeBuffersFn(IntPtr self, uint bufferCount, uint width, uint height, uint format, uint flags);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate void CopySubresourceRegionFn(IntPtr self, IntPtr dst, uint dstSub, uint dstX, uint dstY, uint dstZ, IntPtr src, uint srcSub, ref D3D11_BOX box);

        static IntPtr Vtbl(IntPtr obj, int index) { return ((IntPtr*)*(IntPtr*)obj)[index]; }
        static T Method<T>(IntPtr obj, int index) { return Marshal.GetDelegateForFunctionPointer<T>(Vtbl(obj, index)); }

        static IntPtr Query(IntPtr obj, string guid)
        {
            var id = new Guid(guid);
            IntPtr res;
            Marshal.ThrowExceptionForHR(Marshal.QueryInterface(obj, ref id, out res));
            return res;
        }

        readonly Arrivals arrivals = new Arrivals();
        readonly object gate = new object();
        readonly IntPtr dev, ctx, dxgi, adapter, factory, sc;
        readonly IDirect3DDevice winrtDevice;
        readonly GraphicsCaptureItem item;
        readonly Direct3D11CaptureFramePool pool;
        readonly GraphicsCaptureSession session;
        readonly GetBufferFn getBuffer;
        readonly PresentFn present;
        readonly ResizeBuffersFn resizeBuffers;
        readonly CopySubresourceRegionFn copyRegion;
        readonly Action onClosed;
        int width, height, poolWidth, poolHeight;
        volatile bool disposed;

        WgcMirror(IntPtr showHwnd, IntPtr mirrorHwnd, int w, int h, Action onClosed)
        {
            width = w;
            height = h;
            this.onClosed = onClosed;
            if (!ApiInformation.IsPropertyPresent("Windows.Graphics.Capture.GraphicsCaptureSession", "IsCursorCaptureEnabled"))
                throw new NotSupportedException("Windows.Graphics.Capture.GraphicsCaptureSession.IsCursorCaptureEnabled is not supported on this OS.");

            IntPtr insp = IntPtr.Zero;
            IntPtr itemPtr = IntPtr.Zero;
            try
            {
                int lvl;
                Marshal.ThrowExceptionForHR(D3D11CreateDevice(IntPtr.Zero, 1, IntPtr.Zero, 0x20, IntPtr.Zero, 0, 7, out dev, out lvl, out ctx));
                dxgi = Query(dev, "54ec77fa-1377-44e6-8c32-88fd5f44c84c");
                Marshal.ThrowExceptionForHR(CreateDirect3D11DeviceFromDXGIDevice(dxgi, out insp));
                winrtDevice = (IDirect3DDevice)Marshal.GetObjectForIUnknown(insp);

                Marshal.ThrowExceptionForHR(Method<GetParentFn>(dxgi, 7)(dxgi, out adapter));
                var factoryGuid = new Guid("50c83a1c-e072-4c48-87b0-3630fa36a6d0");
                Marshal.ThrowExceptionForHR(Method<GetParentIidFn>(adapter, 6)(adapter, ref factoryGuid, out factory));

                var desc = new DXGI_SWAP_CHAIN_DESC1
                {
                    Width = (uint)w,
                    Height = (uint)h,
                    Format = 87, // DXGI_FORMAT_B8G8R8A8_UNORM
                    SampleCount = 1,
                    BufferUsage = 0x20, // DXGI_USAGE_RENDER_TARGET_OUTPUT
                    BufferCount = 2,
                    Scaling = 1, // DXGI_SCALING_STRETCH
                    SwapEffect = 4, // DXGI_SWAP_EFFECT_FLIP_DISCARD
                    AlphaMode = 3 // DXGI_ALPHA_MODE_IGNORE
                };
                Marshal.ThrowExceptionForHR(Method<CreateSwapChainFn>(factory, 15)(factory, dev, mirrorHwnd, ref desc, IntPtr.Zero, IntPtr.Zero, out sc));

                var interop = (IGraphicsCaptureItemInterop)WindowsRuntimeMarshal.GetActivationFactory(typeof(GraphicsCaptureItem));
                var itemIid = new Guid("79C3F95B-31F7-4EC2-A464-632EF5D30760");
                itemPtr = interop.CreateForWindow(showHwnd, ref itemIid);
                item = (GraphicsCaptureItem)Marshal.GetObjectForIUnknown(itemPtr);

                poolWidth = item.Size.Width;
                poolHeight = item.Size.Height;
                pool = Direct3D11CaptureFramePool.CreateFreeThreaded(winrtDevice, DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, item.Size);
                session = pool.CreateCaptureSession(item);
                session.IsCursorCaptureEnabled = false;
                if (ApiInformation.IsPropertyPresent("Windows.Graphics.Capture.GraphicsCaptureSession", "IsBorderRequired"))
                {
                    try { session.IsBorderRequired = false; }
                    catch (Exception e) { Io.Log("wgc IsBorderRequired=false failed: " + e.Message); }
                }

                getBuffer = Method<GetBufferFn>(sc, 9);
                present = Method<PresentFn>(sc, 8);
                resizeBuffers = Method<ResizeBuffersFn>(sc, 13);
                copyRegion = Method<CopySubresourceRegionFn>(ctx, 46);

                if (onClosed != null) item.Closed += OnItemClosed;
                pool.FrameArrived += OnFrameArrived;
                session.StartCapture();
            }
            catch
            {
                Dispose();
                throw;
            }
            finally
            {
                if (itemPtr != IntPtr.Zero) Marshal.Release(itemPtr);
                if (insp != IntPtr.Zero) Marshal.Release(insp);
            }
        }

        public static WgcMirror Start(IntPtr showHwnd, IntPtr mirrorHwnd, int w, int h, Action onClosed = null)
        {
            return new WgcMirror(showHwnd, mirrorHwnd, w, h, onClosed);
        }

        void OnItemClosed(GraphicsCaptureItem sender, object args)
        {
            if (disposed) return;
            onClosed?.Invoke();
        }

        void OnFrameArrived(Direct3D11CaptureFramePool sender, object args)
        {
            arrivals.Add(() => DrawNewest(sender));
        }

        /// <summary>The newest picture of the pool; null when it is empty.</summary>
        static Direct3D11CaptureFrame Newest(Direct3D11CaptureFramePool pool)
        {
            Direct3D11CaptureFrame newest = null, frame;
            while ((frame = pool.TryGetNextFrame()) != null)
            {
                newest?.Dispose();
                newest = frame;
            }
            return newest;
        }

        void DrawNewest(Direct3D11CaptureFramePool sender)
        {
            if (disposed) return;
            if (!System.Threading.Monitor.TryEnter(gate, 0)) return; // being disposed
            try
            {
                if (disposed) return;
                try
                {
                    using (var frame = Newest(sender))
                    {
                        if (frame == null) return;
                        int fw = frame.ContentSize.Width, fh = frame.ContentSize.Height;
                        if (fw > 0 && fh > 0 && (fw != poolWidth || fh != poolHeight))
                        {
                            poolWidth = fw;
                            poolHeight = fh;
                            pool.Recreate(winrtDevice, DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, frame.ContentSize);
                            if (fw != width || fh != height)
                            {
                                int hr = resizeBuffers(sc, 2, (uint)fw, (uint)fh, 87, 0);
                                if (hr == 0) { width = fw; height = fh; }
                                else Io.Log("wgc ResizeBuffers failed: 0x" + hr.ToString("X"));
                            }
                        }
                        var texGuid = new Guid("6f15aaf2-d208-4e89-9ab4-489535d34f9c");
                        IntPtr src = ((IDirect3DDxgiInterfaceAccess)(object)frame.Surface).GetInterface(ref texGuid);
                        IntPtr back = IntPtr.Zero;
                        try
                        {
                            Marshal.ThrowExceptionForHR(getBuffer(sc, 0, ref texGuid, out back));
                            int cw = Math.Min(width, frame.ContentSize.Width);
                            int ch = Math.Min(height, frame.ContentSize.Height);
                            if (cw > 0 && ch > 0)
                            {
                                var box = new D3D11_BOX { Left = 0, Top = 0, Front = 0, Right = (uint)cw, Bottom = (uint)ch, Back = 1 };
                                copyRegion(ctx, back, 0, 0, 0, 0, src, 0, ref box);
                            }
                            present(sc, 0, 0);
                        }
                        finally
                        {
                            if (back != IntPtr.Zero) Marshal.Release(back);
                            if (src != IntPtr.Zero) Marshal.Release(src);
                        }
                    }
                }
                catch (Exception e)
                {
                    Io.Log("wgc frame: " + e.Message);
                }
            }
            finally
            {
                System.Threading.Monitor.Exit(gate);
            }
        }

        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            Io.Log("teardown: WgcMirror.Dispose start");
            try { if (item != null && onClosed != null) item.Closed -= OnItemClosed; } catch { }
            try { if (pool != null) pool.FrameArrived -= OnFrameArrived; } catch { }
            // Dispose WinRT capture objects outside `gate` with a bounded wait so an in-flight
            // FrameArrived/Present on the mirror UI thread cannot deadlock teardown.
            var winrtDone = System.Threading.Tasks.Task.Run(() =>
            {
                try { session?.Dispose(); } catch { }
                try { pool?.Dispose(); } catch { }
                try { (winrtDevice as IDisposable)?.Dispose(); } catch { }
            });
            if (!winrtDone.Wait(500))
            {
                Io.Log("teardown: WgcMirror WinRT dispose timed out, skipping COM release");
            }
            else if (System.Threading.Monitor.TryEnter(gate, 500))
            {
                try
                {
                    if (sc != IntPtr.Zero) Marshal.Release(sc);
                    if (factory != IntPtr.Zero) Marshal.Release(factory);
                    if (adapter != IntPtr.Zero) Marshal.Release(adapter);
                    if (dxgi != IntPtr.Zero) Marshal.Release(dxgi);
                    if (ctx != IntPtr.Zero) Marshal.Release(ctx);
                    if (dev != IntPtr.Zero) Marshal.Release(dev);
                }
                finally
                {
                    System.Threading.Monitor.Exit(gate);
                }
            }
            else
            {
                Io.Log("teardown: WgcMirror gate timed out, skipping COM release");
            }
            Io.Log("teardown: WgcMirror.Dispose done");
        }
    }
}
