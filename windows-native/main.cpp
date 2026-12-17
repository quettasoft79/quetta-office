// SPDX-License-Identifier: AGPL-3.0-only
// Quetta Soft, 2026-12-15. Native host for the modified ONLYOFFICE editor.
#include <windows.h>
#include <appmodel.h>
#include <commdlg.h>
#include <shellapi.h>
#include <shlobj.h>
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <memory>
#include <vector>
#include <string>
#include "applicationmanager.h"
#include "OfficeFileFormats.h"
#include <mutex>
#include <cwctype>
#include <deque>

namespace fs = std::filesystem;
using namespace NSEditorApi;
using std::wstring;
constexpr UINT eventMsg = WM_APP+1, loadedMsg = WM_APP+2;
enum Commands { Open=100, Word, Sheet, Slides, Save, Close, License, Notice, Help, StoreUpdates, ManageInstall };
static bool packaged() {
    UINT32 length = 0;
    return GetCurrentPackageFullName(&length, nullptr) == ERROR_INSUFFICIENT_BUFFER;
}
static const wchar_t cls[] = L"QuettaNativeOffice";
static fs::path root, profile;
static const auto epoch = GetTickCount64();
static void mark(const char* event, int code=0) {
    if (GetEnvironmentVariableW(L"QUETTA_PERF",nullptr,0))
        std::ofstream(profile/L"perf.log", std::ios::app) << GetTickCount64()-epoch << " " << event << " " << code << "\n";
}
struct Editor : CCefViewWidgetImpl {
    CCefViewEditor* view = nullptr;
    HWND frame = nullptr;
    fs::path path;
    bool loaded=false;
    void OnLoaded() override { PostMessageW(frame,loadedMsg,0,0); }
    // The SDK calls this on the CEF UI thread before updating zoom and layout.
    // cef_width/height alone only size the browser at creation.
    void UpdateSize() override {
        RECT client{};
        if (!frame || IsIconic(frame) || !GetClientRect(frame, &client) ||
            client.right <= 0 || client.bottom <= 0) return;
        HWND browser = FindWindowExW(frame, nullptr, L"CefBrowserWindow", nullptr);
        if (!browser) return;
        RECT bounds{};
        if (GetWindowRect(browser, &bounds)) {
            MapWindowPoints(nullptr, frame, reinterpret_cast<POINT*>(&bounds), 2);
            if (EqualRect(&client, &bounds)) return;
        }
        SetWindowPos(browser, nullptr, 0, 0, client.right, client.bottom,
                     SWP_NOACTIVATE | SWP_NOZORDER);
    }
    void size() {
        RECT r{};
        GetClientRect(frame,&r);
        cef_width=r.right;
        cef_height=r.bottom;
        if (view && cef_width && cef_height) view->resizeEvent();
    }
};
static std::vector<std::unique_ptr<Editor>> windows;
static CAscApplicationManager* manager;
static HWND receiver;
static std::mutex eventLock;
static std::deque<CAscCefMenuEvent*> events;
static bool stopping=false;
static constexpr UINT openNext = WM_APP+3;
static std::deque<fs::path> pending;
static constexpr wchar_t dispatchClass[] = L"QuettaOffice.Native.Dispatch.1";
static constexpr ULONG_PTR openRequest = 0x514F4631;

static bool sameApp(HWND hwnd) {
    DWORD id=0;
    GetWindowThreadProcessId(hwnd,&id);
    HANDLE process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,id);
    if (!process) return false;
    wchar_t path[32768];
    DWORD n=std::size(path);
    bool ok=QueryFullProcessImageNameW(process,0,path,&n);
    CloseHandle(process);
    std::error_code ec;
    return ok && fs::equivalent(path,root/L"DesktopEditors.exe",ec);
}
static bool forward(HWND dest, const fs::path& doc){
    if (!sameApp(dest)) return false;
    auto name=doc.wstring();
    COPYDATASTRUCT data{openRequest, DWORD((name.size()+1)*sizeof(wchar_t)), name.data()};
    DWORD_PTR result=0;
    return SendMessageTimeoutW(dest, WM_COPYDATA, reinterpret_cast<WPARAM>(receiver),
        reinterpret_cast<LPARAM>(&data), SMTO_ABORTIFHUNG|SMTO_BLOCK,3000,&result) && result;
}
static void raise(HWND h) {
    if(IsIconic(h)) ShowWindow(h, SW_RESTORE);
    SetForegroundWindow(h);
}

struct Listener : CAscCefMenuEventListener {
    void OnEvent(CAscCefMenuEvent* e) override {
        if (!e) return;
        std::lock_guard<std::mutex> lock(eventLock);
        if (stopping || !PostMessageW(receiver,eventMsg,0,0)) e->Release();
        else events.push_back(e);
    }
};
static wstring choose(HWND parent, bool save, const wstring& initial=L"") {
    wchar_t filename[32768]={};
    wcsncpy_s(filename,initial.c_str(),_TRUNCATE);
    OPENFILENAMEW dlg{sizeof(dlg)};
    dlg.hwndOwner=parent;
    dlg.lpstrFile=filename;
    dlg.nMaxFile=std::size(filename);
    dlg.lpstrFilter=save ? L"모든 파일\0*.*\0" : L"문서\0*.hwp;*.hwpx;*.docx;*.doc;*.xlsx;*.xls;*.pptx;*.ppt;*.pdf;*.odt;*.txt;*.csv\0모든 파일\0*.*\0";
    dlg.Flags=OFN_EXPLORER|OFN_NOCHANGEDIR|OFN_PATHMUSTEXIST|(save?OFN_OVERWRITEPROMPT:OFN_FILEMUSTEXIST);
    return (save?GetSaveFileNameW(&dlg):GetOpenFileNameW(&dlg)) ? filename : L"";
}
static void create(HWND parent, int cmd, fs::path file={});
static void handle(CAscCefMenuEvent* event) {
    const int id=event->get_SenderId();
    Editor* win=nullptr;
    for (auto& w:windows) if(w->view && w->view->GetId()==id) win=w.get();
    mark("event",event->m_nType);
    if (!win) return;
    #ifdef QUETTA_TEST
    if(event->m_nType==ASC_MENU_EVENT_TYPE_CEF_JS_MESSAGE){
        auto js=static_cast<CAscJSMessage*>(event->m_pData);
        std::wofstream(profile/L"probe.log",std::ios::app)<<GetTickCount64()-epoch<<L" "<<js->get_Name()<<L" "<<js->get_Value()<<L"\n";
    }
    #endif
    switch(event->m_nType){
    case ASC_MENU_EVENT_TYPE_CEF_ONCLOSE:
    case ASC_MENU_EVENT_TYPE_CEF_ONBEFORECLOSE:
        PostMessageW(win->frame,WM_CLOSE,0,0);
        break;
    case ASC_MENU_EVENT_TYPE_CEF_MODIFY_CHANGED:
    case ASC_MENU_EVENT_TYPE_CEF_DOCUMENT_NAME:{
        const auto actual=win->view->GetLocalFilePath();
        if(!actual.empty()) win->path=actual;
        auto title=win->path.empty()?wstring(L"새 문서"):win->path.filename().wstring();
        if(win->view->GetModified()) title=L"* "+title;
        SetWindowTextW(win->frame,(title+L" — Quetta Office").c_str());
        break;
    }
    case ASC_MENU_EVENT_TYPE_CEF_LOCALFILE_OPEN:
        PostMessageW(win->frame,WM_COMMAND,Open,0);
        break;
    case ASC_MENU_EVENT_TYPE_CEF_LOCALFILE_ADDIMAGE:
    case ASC_MENU_EVENT_TYPE_DOCUMENTEDITORS_OPENFILENAME_DIALOG:{
        auto req=static_cast<CAscLocalOpenFileDialog*>(event->m_pData);
        auto path=choose(win->frame,false);
        req->put_IsMultiselect(true);
        if(!path.empty()) req->get_Files().push_back(path);
        event->AddRef();
        manager->Apply(event);
        break;
    }
    case ASC_MENU_EVENT_TYPE_CEF_LOCALFILE_SAVE:{
        auto req=static_cast<CAscLocalSaveFileDialog*>(event->m_pData);
        auto data=new CAscLocalSaveFileDialog;
        data->put_Id(req->get_Id());
        auto path=choose(win->frame,true,fs::path(req->get_Path()).filename().wstring());
        if(!path.empty()){
            auto ext=fs::path(path).extension().wstring();
            std::transform(ext.begin(),ext.end(),ext.begin(),::towlower);
            int fmt=ext==L".hwp" ? (AVS_OFFICESTUDIO_FILE_DOCUMENT_HWP) :
                    ext==L".hwpx" ? (AVS_OFFICESTUDIO_FILE_DOCUMENT_HWPX) :
                    CAscApplicationManager::GetFileFormatByExtentionForSave(L"document"+ext);
            const auto& allowed=req->get_SupportFormats();
            if(fmt<=0 || (!allowed.empty() && std::find(allowed.begin(),allowed.end(),fmt)==allowed.end())){
                MessageBoxW(win->frame,L"이 문서에 지원되는 저장 확장자를 지정하세요.",L"Quetta Office",MB_OK|MB_ICONWARNING);
                path.clear();
            }else data->put_FileType(fmt);
        }
        data->put_Path(path);
        auto reply=new CAscMenuEvent(ASC_MENU_EVENT_TYPE_CEF_LOCALFILE_SAVE_PATH);
        reply->m_pData=data;
        manager->Apply(reply);
        break;
    }
    case ASC_MENU_EVENT_TYPE_CEF_ONKEYBOARDDOWN:{
        auto key=static_cast<CAscKeyboardDown*>(event->m_pData);
        if(key && key->get_IsCtrl() && key->get_KeyCode()=='O') PostMessageW(win->frame,WM_COMMAND,Open,0);
        break;
    }
    }
}
static LRESULT CALLBACK dispatch(HWND h, UINT msg, WPARAM wp, LPARAM lp) {
    if(msg==eventMsg){
        CAscCefMenuEvent* event;
        {
            std::lock_guard<std::mutex> lock(eventLock);
            if(events.empty()) return 0;
            event=events.front();
            events.pop_front();
        }
        handle(event);
        event->Release();
        return 0;
    }
    if(msg==WM_COPYDATA){
        if(!sameApp(reinterpret_cast<HWND>(wp))) return FALSE;
        auto data=reinterpret_cast<COPYDATASTRUCT*>(lp);
        if(!data || data->dwData!=openRequest || !data->lpData || !data->cbData ||
           data->cbData>65536 || data->cbData%sizeof(wchar_t))return FALSE;
        auto ptr=static_cast<const wchar_t*>(data->lpData);
        size_t length=data->cbData/sizeof(wchar_t);
        if(ptr[length-1] || wcslen(ptr)!=length-1) return FALSE;
        fs::path doc(ptr);
        if(!doc.empty() && !doc.is_absolute()) return FALSE;
        pending.push_back(doc);
        return PostMessageW(h,openNext,0,0);
    }
    if(msg==openNext && !pending.empty()){
        auto file=pending.front();
        pending.pop_front();
        if(!file.empty()) create(nullptr,Open,file);
        else for(auto& w:windows) if(w->view){raise(w->frame);break;}
        return 0;
    }
    return DefWindowProcW(h,msg,wp,lp);
}
static LRESULT CALLBACK proc(HWND h, UINT msg, WPARAM wp, LPARAM lp){
    auto ed=reinterpret_cast<Editor*>(GetWindowLongPtrW(h,GWLP_USERDATA));
    if(msg==WM_NCCREATE){
        ed=static_cast<Editor*>(reinterpret_cast<CREATESTRUCTW*>(lp)->lpCreateParams);
        ed->frame=h;
        ed->cef_handle=h;
        SetWindowLongPtrW(h,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(ed));
    }
    if(!ed) return DefWindowProcW(h,msg,wp,lp);
    switch(msg){
    #ifdef QUETTA_TEST
    case WM_TIMER:
        if(ed->view && ed->loaded && wp==10){
            ed->view->ExecuteInAllFrames(R"JS(
            (function(){
              if(!window.AscDesktopEditor || !window.AscDesktopEditor.js_message) return;
              const api=window.editor || window.Asc && window.Asc.editor;
              if(!window.__qProbe) {window.__qProbe=1;AscDesktopEditor.js_message('qframe',location.pathname.split('/').slice(-3,-1).join('/'));}
              if(api && api.asc_registerCallback && !window.__qApi){
                window.__qApi=1;
                api.asc_registerCallback('asc_onDocumentContentReady',function(){
                  AscDesktopEditor.js_message('ready','1');
                });
              }
              if(api && api.WordControl && api.WordControl.m_oLogicDocument){
                const content=api.WordControl.m_oLogicDocument.Content;
                if(content && content.length && !window.__qReady){
                  window.__qReady=1;
                  AscDesktopEditor.js_message('qdoc',String(content.length));
                  const tables=content.filter(t=>t.GetRowsCount);
                  AscDesktopEditor.js_message('tables',String(tables.length));
                }
              }
            })();
            )JS");
        }
        if(wp==11){KillTimer(h,11);PostMessageW(h,WM_CLOSE,0,0);}
        return 0;
    #endif
    case loadedMsg: ed->loaded=true; mark("loaded"); ed->size(); return 0;
    case WM_MOVE: if(ed->view) ed->view->moveEvent();return 0;
    case WM_SIZE: if(wp!=SIZE_MINIMIZED) ed->size(); return 0;
    case WM_DPICHANGED: {
        const auto* r = reinterpret_cast<const RECT*>(lp);
        SetWindowPos(h, nullptr, r->left, r->top, r->right-r->left, r->bottom-r->top,
                     SWP_NOACTIVATE | SWP_NOZORDER);
        ed->size();
        return 0;
    }
    case WM_DROPFILES:{
        auto dropped=reinterpret_cast<HDROP>(wp);
        wchar_t file[32768];
        UINT count=DragQueryFileW(dropped,0xffffffff,nullptr,0);
        for(UINT i=0;i<count;++i) if(DragQueryFileW(dropped,i,file,std::size(file))) create(h,Open,file);
        DragFinish(dropped);
        return 0;
    }
    case WM_SETFOCUS: if(ed->view) ed->view->focus(); return 0;
    case WM_COMMAND:
        switch(LOWORD(wp)){
        case Word: case Sheet: case Slides: case Open: create(h,LOWORD(wp)); break;
        case Save: if(ed->view && ed->loaded) ed->view->Apply(new CAscMenuEvent(ASC_MENU_EVENT_TYPE_CEF_SAVE)); break;
        case Close: PostMessageW(h,WM_CLOSE,0,0); break;
        case StoreUpdates:
            if (packaged() && reinterpret_cast<INT_PTR>(ShellExecuteW(h, L"open",
                    L"ms-windows-store://downloadsandupdates", nullptr, nullptr, SW_SHOW)) <= 32)
                MessageBoxW(h, L"Microsoft Store를 열 수 없습니다. Store 앱에서 다운로드 및 업데이트를 확인하세요.",
                            L"Quetta Office", MB_OK | MB_ICONWARNING);
            break;
        case ManageInstall:
            if (packaged() && reinterpret_cast<INT_PTR>(ShellExecuteW(h, L"open",
                    L"ms-settings:appsfeatures", nullptr, nullptr, SW_SHOW)) <= 32)
                MessageBoxW(h, L"Windows 설정에서 앱 목록을 열고 QUETTA OFFICE를 선택하세요.",
                            L"Quetta Office", MB_OK | MB_ICONINFORMATION);
            break;
        case Help:
            MessageBoxW(h,
                L"파일 → 열기에서 HWP 또는 HWPX 문서를 선택하세요.\n"
                L"원본을 보존하려면 사본에서 작업하고 저장 후 표와 쪽 나눔을 확인하세요.\n\n"
                L"본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.",
                L"Quetta Office · HWP 도움말", MB_OK | MB_ICONINFORMATION);
            break;
        case License: case Notice:{
            auto p=root/(LOWORD(wp)==Notice?L"NOTICE.txt":L"LICENSE.txt");
            if (reinterpret_cast<INT_PTR>(ShellExecuteW(h,L"open",p.c_str(),nullptr,nullptr,SW_SHOW)) <= 32)
                MessageBoxW(h,L"라이선스 및 공개 소스\nhttps://github.com/quettasoft79/quetta-office",
                            L"Quetta Office", MB_OK | MB_ICONINFORMATION);
            break;
        }}
        return 0;
    case WM_CLOSE:
        if(ed->view){
            if(ed->view->IsSaveLocked() || ed->view->IsBuilding()){
                MessageBoxW(h,L"문서 처리 중입니다. 잠시 후 다시 시도하세요.",L"Quetta Office",MB_OK);return 0;
            }
            if(ed->view->GetModified() && MessageBoxW(h,L"저장하지 않은 변경 사항을 버리고 닫을까요?",L"Quetta Office",MB_YESNO|MB_DEFBUTTON2|MB_ICONWARNING)!=IDYES) return 0;
            auto id=ed->view->GetId();
            ed->view=nullptr;
            manager->DestroyCefView(id,true);
        }
        DestroyWindow(h);
        if (std::none_of(windows.begin(),windows.end(),[](auto& e){return e->view!=nullptr;}))
            PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(h,msg,wp,lp);
}
static void create(HWND parent,int cmd, fs::path file){
    if(cmd==Open && file.empty()) file=choose(parent,false);
    if(cmd==Open && file.empty()) return;
    int format=0;
    if(cmd==Open){
        std::error_code ec;
        for(const auto& other:windows){
            if(other->view && !other->path.empty() && fs::equivalent(file,other->path,ec)){
                raise(other->frame);
                mark("reuse");
                return;
            }
        }
        if(!fs::is_regular_file(file,ec) || (format=CCefViewEditor::GetFileFormat(file.wstring()))<=0){
            MessageBoxW(parent,L"문서를 열 수 없습니다.",L"Quetta Office",MB_OK|MB_ICONWARNING);
            return;
        }
    }
    windows.emplace_back(std::make_unique<Editor>());
    auto& ed=*windows.back();
    ed.path=file;
    auto bar=CreateMenu(), menu=CreatePopupMenu();
    AppendMenuW(menu,MF_STRING,Open,L"열기...\tCtrl+O");
    AppendMenuW(menu,MF_STRING,Word,L"새 문서");
    AppendMenuW(menu,MF_STRING,Sheet,L"새 스프레드시트");
    AppendMenuW(menu,MF_STRING,Slides,L"새 프레젠테이션");
    AppendMenuW(menu,MF_STRING,Save,L"저장\tCtrl+S");
    if (packaged()) {
        AppendMenuW(menu,MF_STRING,StoreUpdates,L"Microsoft Store 업데이트 열기…");
        AppendMenuW(menu,MF_STRING,ManageInstall,L"설치 관리 및 제거 설정 열기…");
    }
    AppendMenuW(menu,MF_STRING,Close,L"닫기");
    AppendMenuW(bar,MF_POPUP,reinterpret_cast<UINT_PTR>(menu),L"파일(&F)");
    AppendMenuW(bar,MF_STRING,Help,L"HWP 도움말");
    AppendMenuW(bar,MF_STRING,Notice,L"ONLYOFFICE 기반 수정판 · 저작권");
    AppendMenuW(bar,MF_STRING,License,L"라이선스");
    auto title=(file.empty()?wstring(L"새 문서"):file.filename().wstring())+L" — Quetta Office";
    HWND frame=CreateWindowExW(0,cls,title.c_str(),WS_OVERLAPPEDWINDOW|WS_CLIPCHILDREN,
        CW_USEDEFAULT,CW_USEDEFAULT,1100,760,nullptr,bar,GetModuleHandleW(nullptr),&ed);
    if(!frame){DestroyMenu(bar);windows.pop_back();return;}
    DragAcceptFiles(frame,TRUE);
    ShowWindow(frame,SW_SHOWNORMAL);
    ed.size();
    ed.view=manager->CreateCefEditor(&ed);
    if(!ed.view){DestroyWindow(frame);windows.pop_back();return;}
    mark("open",format);
    if(cmd==Open) ed.view->OpenLocalFile(file.wstring(),format,L"lang=ko");
    else ed.view->CreateLocalFile(cmd==Sheet?AscEditorType::etSpreadsheet:cmd==Slides?AscEditorType::etPresentation:AscEditorType::etDocument);
    mark("opening");
    #ifdef QUETTA_TEST
    SetTimer(frame,10,45,nullptr);
    SetTimer(frame,11,4200,nullptr);
    #endif
}
int WINAPI wWinMain(HINSTANCE instance,HINSTANCE,LPWSTR,int){

    wchar_t path[32768]={};
    GetModuleFileNameW(nullptr,path,std::size(path));
    root=fs::path(path).parent_path();
    if(FAILED(SHGetFolderPathW(nullptr,CSIDL_LOCAL_APPDATA,nullptr,SHGFP_TYPE_CURRENT,path))) return 2;
    profile=fs::path(path)/L"Quetta Office Native";
    std::error_code failure;
    fs::create_directories(profile,failure);
    if(failure) return 7;
    mark("start");
    OleInitialize(nullptr);
    Core_SetProcessDpiAwareness();
    WNDCLASSW wc{};
    wc.hInstance=instance;wc.lpfnWndProc=proc;wc.lpszClassName=cls;
    wc.hCursor=LoadCursorW(nullptr,IDC_ARROW);
    wc.hIcon=static_cast<HICON>(LoadImageW(nullptr,(root/L"app.ico").c_str(),IMAGE_ICON,0,0,LR_LOADFROMFILE|LR_DEFAULTSIZE));
    wc.hbrBackground=GetSysColorBrush(COLOR_WINDOW);
    if(!RegisterClassW(&wc))return 3;
    int argc=0;
    auto args=CommandLineToArgvW(GetCommandLineW(),&argc);
    fs::path requested;
    if(argc>1) requested=fs::absolute(args[1]);
    LocalFree(args);
    HWND existing=FindWindowExW(HWND_MESSAGE,nullptr,dispatchClass,nullptr);
    wc.lpszClassName=dispatchClass;
    wc.lpfnWndProc=dispatch;
    if(!RegisterClassW(&wc)) return 4;
    receiver=CreateWindowExW(0,dispatchClass,L"",0,0,0,0,0,HWND_MESSAGE,nullptr,instance,nullptr);
    if(!receiver) return 5;
    if(existing && sameApp(existing)){
        bool ok=forward(existing,requested);
        DestroyWindow(receiver);
        OleUninitialize();
        return ok?0:6;
    }
    // Prevent two initial launches from concurrently writing the same CEF profile.
    HANDLE guard=CreateFileW((profile/L"instance.lock").c_str(),GENERIC_WRITE,0,nullptr,OPEN_ALWAYS,FILE_ATTRIBUTE_NORMAL,nullptr);
    if(guard==INVALID_HANDLE_VALUE){
        MessageBoxW(nullptr,L"기존 창에서 문서를 열어 주세요.",L"Quetta Office",MB_OK);
        return 8;
    }
    char name[]="DesktopEditors.exe";
    char* argv[]={name,nullptr};
    CApplicationCEF::Prepare(1,argv);
    Listener listener;
    CAscApplicationManager mgr;
    manager=&mgr;
    auto& st=mgr.m_oSettings;
    st.SetUserDataPath(profile.wstring());
    fs::create_directories(st.recover_path);
    fs::create_directories(st.fonts_cache_info_path);
    fs::create_directories(st.user_plugins_path);
    st.country="KR";
    st.additional_fonts_folder.push_back((root/L"fonts").generic_wstring());
    mgr.SetEventListener(&listener);
    CApplicationCEF app;
    mark("init");
    app.Init_CEF(&mgr,1,argv);
    mark("cef");
    mgr.CheckFonts();
    mark("fonts");
    create(nullptr,requested.empty()?Word:Open,requested);
    mgr.StartSpellChecker();
    if(!windows.empty() && windows.front()->view){
        MSG msg{};
        while(GetMessageW(&msg,nullptr,0,0)>0){
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    mark("exit");
    {
        std::lock_guard<std::mutex> lock(eventLock);
        stopping=true;
    }
    for(auto e:events) e->Release();
    mgr.CloseApplication();
    CloseHandle(guard);
    DestroyWindow(receiver);
    OleUninitialize();
    return 0;
}
