#define NOMINMAX
#include <windows.h>
#include <tlhelp32.h>
#include <dwmapi.h>
#include <d3d11.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <winrt/Windows.Foundation.h>
#include <cstdio>
#include <fcntl.h>
#include <io.h>
#include <vector>
#include <stdexcept>
#include <algorithm>
#include <memory>
#include "guide.h"

using namespace winrt;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
using namespace winrt::Windows::Graphics::DirectX::Direct3D11;

struct Target { HWND window{}; DWORD pid{}; };
struct Search { std::vector<DWORD> pids; std::vector<Target> matches; };

bool titleMatches(HWND w) {
    wchar_t title[16]{};
    return GetWindowTextW(w, title, 16) == 8 && wcscmp(title, L"Endfield") == 0;
}

Target findTarget() {
    Search search;
    // Toolhelp's process list exposes executable names without opening the game.
    HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE_VALUE) throw std::runtime_error("target");
    PROCESSENTRY32W entry{sizeof(entry)};
    if (Process32FirstW(snapshot, &entry)) do {
        if (_wcsicmp(entry.szExeFile, L"Endfield.exe") == 0)
            search.pids.push_back(entry.th32ProcessID);
    } while (Process32NextW(snapshot, &entry));
    CloseHandle(snapshot);
    EnumWindows([](HWND w, LPARAM param) -> BOOL {
        auto& s = *reinterpret_cast<Search*>(param);
        DWORD pid{};
        GetWindowThreadProcessId(w, &pid);
        if (std::find(s.pids.begin(), s.pids.end(), pid) != s.pids.end()
            && IsWindowVisible(w) && titleMatches(w)) s.matches.push_back({w, pid});
        return TRUE;
    }, reinterpret_cast<LPARAM>(&search));
    for (auto target : search.matches) if (target.window == GetForegroundWindow()) return target;
    if (search.matches.size() != 1) throw std::runtime_error("target");
    return search.matches.front();
}

RECT clientRect(Target t) {
    RECT rect{};
    POINT origin{};
    DWORD pid{};
    GetWindowThreadProcessId(t.window, &pid);
    DWORD cloaked{};
    DwmGetWindowAttribute(t.window, DWMWA_CLOAKED, &cloaked, sizeof(cloaked));
    if (pid != t.pid || !titleMatches(t.window) || !IsWindowVisible(t.window)
        || IsIconic(t.window) || cloaked || !GetClientRect(t.window, &rect)
        || !ClientToScreen(t.window, &origin) || IsRectEmpty(&rect))
        throw std::runtime_error("unavailable");
    OffsetRect(&rect, origin.x, origin.y);
    return rect;
}

int width(RECT r) { return r.right - r.left; }
int height(RECT r) { return r.bottom - r.top; }

std::vector<BYTE> capture(Target t, RECT client) {
    if (!GraphicsCaptureSession::IsSupported()) throw std::runtime_error("unsupported");
    com_ptr<ID3D11Device> device;
    com_ptr<ID3D11DeviceContext> context;
    check_hresult(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
        D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION,
        device.put(), nullptr, context.put()));
    com_ptr<IInspectable> wrapper;
    check_hresult(CreateDirect3D11DeviceFromDXGIDevice(device.as<IDXGIDevice>().get(), wrapper.put()));
    auto factory = get_activation_factory<GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
    GraphicsCaptureItem item{nullptr};
    check_hresult(factory->CreateForWindow(t.window, guid_of<GraphicsCaptureItem>(), put_abi(item)));
    auto pool = Direct3D11CaptureFramePool::CreateFreeThreaded(wrapper.as<IDirect3DDevice>(),
        DirectXPixelFormat::B8G8R8A8UIntNormalized, 1, item.Size());
    auto session = pool.CreateCaptureSession(item);
    session.IsCursorCaptureEnabled(false);
    session.StartCapture();
    Direct3D11CaptureFrame frame{nullptr};
    auto deadline = GetTickCount64() + 3500;
    while (!frame && GetTickCount64() < deadline) {
        Sleep(12);
        frame = pool.TryGetNextFrame();
    }
    if (!frame) throw std::runtime_error("frame");
    RECT extended{}, outer{};
    DwmGetWindowAttribute(t.window, DWMWA_EXTENDED_FRAME_BOUNDS, &extended, sizeof(extended));
    GetWindowRect(t.window, &outer);
    auto size = frame.ContentSize();
    RECT source{};
    for (RECT candidate : {extended, outer, client}) {
        if (width(candidate) == size.Width && height(candidate) == size.Height) {
            source = candidate;
            break;
        }
    }
    RECT current = clientRect(t);
    if (!EqualRect(&current, &client) || IsRectEmpty(&source) || client.left < source.left
        || client.top < source.top || client.right > source.right || client.bottom > source.bottom)
        throw std::runtime_error("geometry");
    auto access = frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
    com_ptr<ID3D11Texture2D> texture;
    check_hresult(access->GetInterface(__uuidof(ID3D11Texture2D), texture.put_void()));
    D3D11_TEXTURE2D_DESC desc{};
    texture->GetDesc(&desc);
    desc.Width = width(client);
    desc.Height = height(client);
    desc.Usage = D3D11_USAGE_STAGING;
    desc.BindFlags = desc.MiscFlags = 0;
    desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    com_ptr<ID3D11Texture2D> staging;
    check_hresult(device->CreateTexture2D(&desc, nullptr, staging.put()));
    UINT x = client.left - source.left, y = client.top - source.top;
    D3D11_BOX box{x, y, 0, x + desc.Width, y + desc.Height, 1};
    context->CopySubresourceRegion(staging.get(), 0, 0, 0, 0, texture.get(), 0, &box);
    D3D11_MAPPED_SUBRESOURCE mapped{};
    check_hresult(context->Map(staging.get(), 0, D3D11_MAP_READ, 0, &mapped));
    std::vector<BYTE> pixels(size_t(desc.Width) * desc.Height * 4);
    for (UINT row = 0; row < desc.Height; ++row) {
        auto src = static_cast<BYTE*>(mapped.pData) + size_t(row) * mapped.RowPitch;
        auto dst = pixels.data() + size_t(row) * desc.Width * 4;
        for (UINT col = 0; col < desc.Width; ++col, src += 4, dst += 4) {
            dst[0] = src[2]; dst[1] = src[1]; dst[2] = src[0]; dst[3] = 255;
        }
    }
    context->Unmap(staging.get(), 0);
    frame.Close();
    session.Close();
    pool.Close();
    return pixels;
}

// Exclude the screen rectangles of visible windows above the game. This
// also handles a partially covered game and topmost palettes without focus.
class VisibleRegion {
    HRGN previous{};
public:
    ~VisibleRegion() { if (previous) DeleteObject(previous); }
    bool contains(POINT p) const { return previous && PtInRegion(previous,p.x,p.y); }
    void update(HWND game, HWND overlay, RECT client) {
        HRGN region = CreateRectRgn(0, 0, width(client), height(client));
        for (HWND w = GetWindow(game,GW_HWNDPREV); w; w = GetWindow(w,GW_HWNDPREV)) {
            if (w == overlay || !IsWindowVisible(w) || IsIconic(w)) continue;
            DWORD cloaked{};
            DwmGetWindowAttribute(w, DWMWA_CLOAKED, &cloaked, sizeof(cloaked));
            RECT rect{}, overlap{};
            if (cloaked || !GetWindowRect(w,&rect) || !IntersectRect(&overlap,&rect,&client)) continue;
            if (SUCCEEDED(DwmGetWindowAttribute(w,DWMWA_EXTENDED_FRAME_BOUNDS,&rect,sizeof(rect)))
                && !IntersectRect(&overlap,&rect,&client)) continue;
            OffsetRect(&overlap,-client.left,-client.top);
            HRGN cut = CreateRectRgnIndirect(&overlap);
            CombineRgn(region, region, cut, RGN_DIFF);
            DeleteObject(cut);
        }
        if (previous && EqualRgn(previous,region)) { DeleteObject(region); return; }
        if (!previous) previous = CreateRectRgn(0,0,0,0);
        CombineRgn(previous,region,nullptr,RGN_COPY);
        // USER owns region after a successful SetWindowRgn call.
        if (!SetWindowRgn(overlay,region,TRUE)) {
            auto err = GetLastError();
            DeleteObject(region);
            throw std::system_error(err,std::system_category(),"SetWindowRgn");
        }
    }
};

int main() {
    try {
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        init_apartment(apartment_type::multi_threaded);
        _setmode(_fileno(stdout), _O_BINARY);
        auto target = findTarget();
        RECT bounds = clientRect(target);
        bool active = GetForegroundWindow() == target.window;
        auto pixels = capture(target, bounds);
        int header[]{width(bounds),height(bounds)};
        if (fwrite(header, sizeof(header), 1, stdout) != 1 ||
            fwrite(pixels.data(), 1, pixels.size(), stdout) != pixels.size() || fflush(stdout)) return 0;
        HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
        const size_t frameBytes = pixels.size();
        pixels.resize(frameBytes + sizeof(int));
        int hitCount = 0;
        std::unique_ptr<Guide> guide;
        size_t received = 0;
        HWND overlay{};
        HWND lastAbove{};
        VisibleRegion visible;
        for (;;) {
            RECT current = clientRect(target);
            if (!EqualRect(&current, &bounds)) return 0;
            bool focused = GetForegroundWindow() == target.window;
            if (active && !focused) return 0;
            active = focused;
            DWORD available{};
            if (!PeekNamedPipe(input,nullptr,0,nullptr,&available,nullptr)) return 0;
            if (received < pixels.size() && available) {
                DWORD n{};
                DWORD count = static_cast<DWORD>(std::min<size_t>(available, pixels.size()-received));
                if (!ReadFile(input,pixels.data()+received,count,&n,nullptr) || !n) return 0;
                received += n;
            }
            if (!hitCount && received == pixels.size()) {
                memcpy(&hitCount,pixels.data()+frameBytes,sizeof(hitCount));
                if (hitCount<=0 || hitCount>1024) throw std::runtime_error("overlay");
                pixels.resize(pixels.size()+hitCount*sizeof(HitRect));
            }
            if (!overlay && hitCount && received == pixels.size()) {
                std::vector<HitRect> hits(hitCount);
                memcpy(hits.data(),pixels.data()+frameBytes+sizeof(int),hits.size()*sizeof(HitRect));
                for (const auto& hit : hits) {
                    if (hit.piece<1 || IsRectEmpty(&hit.box) || hit.box.left<0 || hit.box.top<0 ||
                        hit.box.right>width(bounds) || hit.box.bottom>height(bounds))
                        throw std::runtime_error("overlay");
                }
                guide=std::make_unique<Guide>(target.window,bounds,pixels,std::move(hits));
                overlay=guide->window;
                visible.update(target.window, overlay, bounds);
                // Set the visibility region BEFORE showing, including when
                // the game is fully obscured and this region is empty.
                auto band = (GetWindowLongPtrW(target.window,GWL_EXSTYLE) & WS_EX_TOPMOST) ? HWND_TOPMOST : HWND_TOP;
                if (!SetWindowPos(overlay, band, 0,0,0,0,
                    SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_SHOWWINDOW)) throw std::system_error(GetLastError(),std::system_category(),"Show overlay");
                fprintf(stderr, "shown\n"); fflush(stderr);
            }
            if (overlay) {
                visible.update(target.window, overlay, bounds);
                POINT cursor{};
                bool hasCursor = GetCursorPos(&cursor) != FALSE;
                cursor.x -= bounds.left;
                cursor.y -= bounds.top;
                guide->hover(cursor,hasCursor && visible.contains(cursor));
                // Windows can deny relative ordering against a privileged
                // window. The visibility region still clips its entire area.
                HWND above = GetWindow(target.window, GW_HWNDPREV);
                if (above != lastAbove && above != overlay && above &&
                    !(GetWindowLongPtrW(above,GWL_EXSTYLE) & WS_EX_TOPMOST))
                    SetWindowPos(overlay, above, 0,0,0,0, SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE);
                lastAbove = above;
            }
            MSG msg;
            while (PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)) DispatchMessageW(&msg);
            if (!available) Sleep(16);
        }
        return 0;
    } catch (const std::exception& e) {
        fprintf(stderr, "%s\n", e.what());
        return 1;
    }
}
