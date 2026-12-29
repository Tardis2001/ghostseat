// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo && windows

// The queue of the card that computes. A game fills the one that draws, and there every step of ours waits for a piece of
// the game. On AMD this one runs beside it. The captured picture takes a single copy in the queue that draws; the size
// and the colours are computed here, and the encoder gets a picture that is already finished.

#define COBJMACROS
#define INITGUID
#define WIDL_EXPLICIT_AGGREGATE_RETURNS
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <d3d11_4.h>
#include <d3d12.h>
#include <d3dcompiler.h>
#include <dxgi1_4.h>
#include <gst/app/gstappsrc.h>
#include <gst/gst.h>
#include <stdlib.h>
#include <string.h>

#include "queue_windows.h"

#define SLOTS 4
#define PLACES 6
#define WAIT_MS 1000

#define DROP(p) do { if (p) { IUnknown_Release((IUnknown *)(p)); (p) = NULL; } } while (0)
#define TRY(step, call) do { hr = (call); if (FAILED(hr)) { *where = (step); goto fail; } } while (0)

typedef struct {
	ID3D11Texture2D *in;
	ID3D12Resource *out;
	UINT64 value; // The copy is ready when the fence gets here. Zero: never used.
} slot;

struct cq {
	ID3D12Device *device;
	ID3D12CommandQueue *queue;
	ID3D12CommandAllocator *memory;
	ID3D12GraphicsCommandList *list;
	ID3D12RootSignature *root;
	ID3D12PipelineState *program;
	ID3D12DescriptorHeap *heap;
	ID3D12Fence *fence;
	UINT64 done;
	HANDLE event;

	// Of the capture. The lock protects the slots, which the capture writes and cq_render reads.
	SRWLOCK lock;
	ID3D11Device *source;
	ID3D11DeviceContext4 *context;
	ID3D11Fence *copied;
	UINT64 copies;
	slot slots[SLOTS];
	UINT width, height;
	int reading;
	// What went wrong in the capture, for the other side to find.
	int32_t broken;
	const char *step;

	volatile LONG users; // The owner and the capture.
};

struct cq_ring {
	volatile LONG users; // The owner and each picture that is still out there.
	volatile LONG taken[PLACES];
	ID3D12Resource *surface[PLACES];
	ID3D11Texture2D *texture[PLACES];
	UINT width, height;
};

static const char shader[] =
	"cbuffer C : register(b0) { float4 rect; uint2 size; uint show; uint pad; };\n"
	"Texture2D<float4> src : register(t0);\n"
	"SamplerState linearClamp : register(s0);\n"
	"RWTexture2D<unorm float> luma : register(u0);\n"
	"RWTexture2D<unorm float2> chroma : register(u1);\n"
	"float3 at(float2 p) {\n"
	"  float2 t = (p - rect.xy) / rect.zw;\n"
	"  if (show == 0 || any(t < 0) || any(t > 1)) return float3(0, 0, 0);\n"
	"  return saturate(src.SampleLevel(linearClamp, t, 0).rgb);\n"
	"}\n"
	"static const float3 k = float3(0.2126, 0.7152, 0.0722);\n"
	"[numthreads(8, 8, 1)] void main(uint3 id : SV_DispatchThreadID) {\n"
	"  if (any(id.xy * 2 >= size)) return;\n"
	"  float3 sum = 0;\n"
	"  for (uint i = 0; i < 4; i++) {\n"
	"    uint2 p = id.xy * 2 + uint2(i & 1, i >> 1);\n"
	"    float3 c = at(p + 0.5);\n"
	"    luma[p] = (16.0 + 219.0 * dot(c, k)) / 255.0;\n"
	"    sum += c;\n"
	"  }\n"
	"  float3 c = sum / 4; float y = dot(c, k);\n"
	"  chroma[id.xy] = (128.0 + 224.0 * float2((c.b - y) / 1.8556, (c.r - y) / 1.5748)) / 255.0;\n"
	"}\n";

static HRESULT card_of(void *device11, IDXGIAdapter **out) {
	IDXGIDevice *dxgi = NULL;
	HRESULT hr = ID3D11Device_QueryInterface((ID3D11Device *)device11, &IID_IDXGIDevice, (void **)&dxgi);
	if (FAILED(hr)) return hr;
	hr = IDXGIDevice_GetAdapter(dxgi, out);
	IDXGIDevice_Release(dxgi);
	return hr;
}

int32_t cq_describe(void *device11, cq_card *out) {
	IDXGIAdapter *card = NULL;
	IDXGIAdapter3 *more = NULL;
	DXGI_ADAPTER_DESC d;
	memset(out, 0, sizeof *out);
	HRESULT hr = card_of(device11, &card);
	if (FAILED(hr)) return hr;
	if (SUCCEEDED(hr = IDXGIAdapter_GetDesc(card, &d))) {
		WideCharToMultiByte(CP_UTF8, 0, d.Description, -1, out->name, sizeof out->name - 1, NULL, NULL);
		out->vendor = d.VendorId;
		out->memory = d.DedicatedVideoMemory;
	}
	if (SUCCEEDED(IDXGIAdapter_QueryInterface(card, &IID_IDXGIAdapter3, (void **)&more))) {
		DXGI_QUERY_VIDEO_MEMORY_INFO m;
		if (SUCCEEDED(IDXGIAdapter3_QueryVideoMemoryInfo(more, 0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &m))) {
			out->budget = m.Budget;
			out->usage = m.CurrentUsage;
		}
		IDXGIAdapter3_Release(more);
	}
	IDXGIAdapter_Release(card);
	return hr;
}

static HRESULT build_program(cq *q, HMODULE d3d12, const char **where) {
	HRESULT hr;
	ID3DBlob *code = NULL, *sig = NULL, *notes = NULL;
	HMODULE compiler = LoadLibraryExW(L"d3dcompiler_47.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
	pD3DCompile compile = compiler ? (pD3DCompile)(void *)GetProcAddress(compiler, "D3DCompile") : NULL;
	PFN_D3D12_SERIALIZE_ROOT_SIGNATURE serialize = (PFN_D3D12_SERIALIZE_ROOT_SIGNATURE)(void *)GetProcAddress(d3d12, "D3D12SerializeRootSignature");
	if (!compile || !serialize) {
		*where = "compiler";
		return E_NOTIMPL;
	}
	TRY("shader", compile(shader, sizeof shader - 1, NULL, NULL, NULL, "main", "cs_5_0", D3DCOMPILE_OPTIMIZATION_LEVEL3, 0, &code, &notes));

	D3D12_DESCRIPTOR_RANGE ranges[2] = {
		{ D3D12_DESCRIPTOR_RANGE_TYPE_SRV, 1, 0, 0, 0 },
		{ D3D12_DESCRIPTOR_RANGE_TYPE_UAV, 2, 0, 0, 1 },
	};
	D3D12_ROOT_PARAMETER params[2];
	memset(params, 0, sizeof params);
	params[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
	params[0].Constants.Num32BitValues = 8;
	params[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
	params[1].DescriptorTable.NumDescriptorRanges = 2;
	params[1].DescriptorTable.pDescriptorRanges = ranges;
	D3D12_STATIC_SAMPLER_DESC sampler;
	memset(&sampler, 0, sizeof sampler);
	sampler.Filter = D3D12_FILTER_MIN_MAG_LINEAR_MIP_POINT;
	sampler.AddressU = sampler.AddressV = sampler.AddressW = D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
	sampler.ComparisonFunc = D3D12_COMPARISON_FUNC_NEVER;
	sampler.MaxLOD = D3D12_FLOAT32_MAX;
	D3D12_ROOT_SIGNATURE_DESC rd = { 2, params, 1, &sampler, D3D12_ROOT_SIGNATURE_FLAG_NONE };
	DROP(notes);
	TRY("root signature", serialize(&rd, D3D_ROOT_SIGNATURE_VERSION_1, &sig, &notes));
	TRY("root signature", ID3D12Device_CreateRootSignature(q->device, 0, ID3D10Blob_GetBufferPointer(sig), ID3D10Blob_GetBufferSize(sig), &IID_ID3D12RootSignature, (void **)&q->root));
	D3D12_COMPUTE_PIPELINE_STATE_DESC pd;
	memset(&pd, 0, sizeof pd);
	pd.pRootSignature = q->root;
	pd.CS.pShaderBytecode = ID3D10Blob_GetBufferPointer(code);
	pd.CS.BytecodeLength = ID3D10Blob_GetBufferSize(code);
	TRY("program", ID3D12Device_CreateComputePipelineState(q->device, &pd, &IID_ID3D12PipelineState, (void **)&q->program));
fail:
	DROP(code);
	DROP(sig);
	DROP(notes);
	return hr;
}

int32_t cq_open(void *device11, cq **out, const char **where) {
	HRESULT hr;
	IDXGIAdapter *card = NULL;
	cq *q = calloc(1, sizeof *q);
	if (!q) return E_OUTOFMEMORY;
	InitializeSRWLock(&q->lock);
	q->reading = -1;
	q->users = 1;
	HMODULE d3d12 = LoadLibraryExW(L"d3d12.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
	PFN_D3D12_CREATE_DEVICE create = d3d12 ? (PFN_D3D12_CREATE_DEVICE)(void *)GetProcAddress(d3d12, "D3D12CreateDevice") : NULL;
	TRY("d3d12.dll", create ? S_OK : E_NOTIMPL);
	TRY("card", card_of(device11, &card));
	TRY("device", create((IUnknown *)card, D3D_FEATURE_LEVEL_11_0, &IID_ID3D12Device, (void **)&q->device));
	D3D12_COMMAND_QUEUE_DESC qd = { D3D12_COMMAND_LIST_TYPE_COMPUTE, D3D12_COMMAND_QUEUE_PRIORITY_HIGH, D3D12_COMMAND_QUEUE_FLAG_NONE, 0 };
	TRY("queue", ID3D12Device_CreateCommandQueue(q->device, &qd, &IID_ID3D12CommandQueue, (void **)&q->queue));
	TRY("allocator", ID3D12Device_CreateCommandAllocator(q->device, D3D12_COMMAND_LIST_TYPE_COMPUTE, &IID_ID3D12CommandAllocator, (void **)&q->memory));
	TRY("fence", ID3D12Device_CreateFence(q->device, 0, D3D12_FENCE_FLAG_NONE, &IID_ID3D12Fence, (void **)&q->fence));
	D3D12_DESCRIPTOR_HEAP_DESC hd = { D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, 3, D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE, 0 };
	TRY("descriptors", ID3D12Device_CreateDescriptorHeap(q->device, &hd, &IID_ID3D12DescriptorHeap, (void **)&q->heap));
	hr = build_program(q, d3d12, where);
	if (FAILED(hr)) goto fail;
	TRY("commands", ID3D12Device_CreateCommandList(q->device, 0, D3D12_COMMAND_LIST_TYPE_COMPUTE, q->memory, q->program, &IID_ID3D12GraphicsCommandList, (void **)&q->list));
	TRY("commands", ID3D12GraphicsCommandList_Close(q->list));
	q->event = CreateEventW(NULL, FALSE, FALSE, NULL);
	TRY("event", q->event ? S_OK : E_OUTOFMEMORY);
	DROP(card);
	*out = q;
	return S_OK;
fail:
	DROP(card);
	cq_close(q);
	return hr;
}

static void drop_slots(cq *q) {
	for (int i = 0; i < SLOTS; i++) {
		DROP(q->slots[i].in);
		DROP(q->slots[i].out);
		q->slots[i].value = 0;
	}
	DROP(q->copied);
	DROP(q->context);
	DROP(q->source);
	q->copies = 0;
	q->width = q->height = 0;
}

void cq_close(cq *q) {
	if (!q || InterlockedDecrement(&q->users) > 0) return;
	drop_slots(q);
	DROP(q->list);
	DROP(q->memory);
	DROP(q->program);
	DROP(q->root);
	DROP(q->heap);
	DROP(q->fence);
	DROP(q->queue);
	DROP(q->device);
	if (q->event) CloseHandle(q->event);
	free(q);
}

// share opens a D3D11 texture in the device of the queue.
static HRESULT share(cq *q, ID3D11Texture2D *texture, ID3D12Resource **out) {
	IDXGIResource1 *shared = NULL;
	HANDLE handle = NULL;
	HRESULT hr = ID3D11Texture2D_QueryInterface(texture, &IID_IDXGIResource1, (void **)&shared);
	if (FAILED(hr)) return hr;
	hr = IDXGIResource1_CreateSharedHandle(shared, NULL, DXGI_SHARED_RESOURCE_READ | DXGI_SHARED_RESOURCE_WRITE, NULL, &handle);
	IDXGIResource1_Release(shared);
	if (FAILED(hr)) return hr;
	hr = ID3D12Device_OpenSharedHandle(q->device, handle, &IID_ID3D12Resource, (void **)out);
	CloseHandle(handle);
	return hr;
}

static HRESULT make_slots(cq *q, ID3D11Device *source, UINT w, UINT h, DXGI_FORMAT format, const char **where) {
	HRESULT hr;
	ID3D11Device5 *five = NULL;
	ID3D11DeviceContext *plain = NULL;
	drop_slots(q);
	ID3D11Device_AddRef(source);
	q->source = source;
	TRY("ID3D11Device5", ID3D11Device_QueryInterface(source, &IID_ID3D11Device5, (void **)&five));
	TRY("capture fence", ID3D11Device5_CreateFence(five, 0, D3D11_FENCE_FLAG_NONE, &IID_ID3D11Fence, (void **)&q->copied));
	ID3D11Device_GetImmediateContext(source, &plain);
	TRY("ID3D11DeviceContext4", ID3D11DeviceContext_QueryInterface(plain, &IID_ID3D11DeviceContext4, (void **)&q->context));
	D3D11_TEXTURE2D_DESC d;
	memset(&d, 0, sizeof d);
	d.Width = w;
	d.Height = h;
	d.MipLevels = d.ArraySize = d.SampleDesc.Count = 1;
	d.Format = format;
	d.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
	d.MiscFlags = D3D11_RESOURCE_MISC_SHARED | D3D11_RESOURCE_MISC_SHARED_NTHANDLE;
	for (int i = 0; i < SLOTS; i++) {
		TRY("captured picture", ID3D11Device_CreateTexture2D(source, &d, NULL, &q->slots[i].in));
		TRY("share the captured picture", share(q, q->slots[i].in, &q->slots[i].out));
	}
	q->width = w;
	q->height = h;
fail:
	DROP(plain);
	DROP(five);
	if (FAILED(hr)) drop_slots(q);
	return hr;
}

// newest is the last slot the card finished copying, or -1.
static int newest(cq *q) {
	int best = -1;
	if (!q->copied) return -1;
	UINT64 done = ID3D11Fence_GetCompletedValue(q->copied);
	for (int i = 0; i < SLOTS; i++) {
		UINT64 v = q->slots[i].value;
		if (v && v <= done && (best < 0 || v > q->slots[best].value)) best = i;
	}
	return best;
}

static HRESULT keep_picture(cq *q, ID3D11Texture2D *texture, UINT sub, UINT w, UINT h, const char **where) {
	HRESULT hr = S_OK;
	ID3D11Device *device = NULL;
	D3D11_TEXTURE2D_DESC d;
	ID3D11Texture2D_GetDesc(texture, &d);
	if (w > d.Width) w = d.Width;
	if (h > d.Height) h = d.Height;
	ID3D11Texture2D_GetDevice(texture, &device);
	AcquireSRWLockExclusive(&q->lock);
	if (device != q->source || w != q->width || h != q->height) {
		// Someone is reading: leave this frame out and change on the next one.
		if (q->reading >= 0) goto out;
		hr = make_slots(q, device, w, h, d.Format, where);
		if (FAILED(hr)) goto out;
	}
	int keep = newest(q), to = -1;
	UINT64 done = ID3D11Fence_GetCompletedValue(q->copied);
	for (int i = 0; i < SLOTS && to < 0; i++)
		if (i != keep && i != q->reading && q->slots[i].value <= done) to = i;
	if (to < 0) goto out; // The card is still busy with the ones before.
	D3D11_BOX box = { 0, 0, 0, w, h, 1 };
	ID3D11DeviceContext4_CopySubresourceRegion(q->context, (ID3D11Resource *)q->slots[to].in, 0, 0, 0, 0, (ID3D11Resource *)texture, sub, &box);
	hr = ID3D11DeviceContext4_Signal(q->context, q->copied, ++q->copies);
	if (FAILED(hr)) *where = "signal";
	else q->slots[to].value = q->copies;
	ID3D11DeviceContext4_Flush(q->context);
out:
	ReleaseSRWLockExclusive(&q->lock);
	ID3D11Device_Release(device);
	return hr;
}

int32_t cq_ring_new(cq *q, void *device11, uint32_t w, uint32_t h, cq_ring **out, const char **where) {
	HRESULT hr;
	cq_ring *r = calloc(1, sizeof *r);
	if (!r) return E_OUTOFMEMORY;
	r->users = 1;
	r->width = w;
	r->height = h;
	// The encoder's own device makes the pictures, as for any other of its inputs, and the queue that computes opens them.
	D3D11_TEXTURE2D_DESC d;
	memset(&d, 0, sizeof d);
	d.Width = w;
	d.Height = h;
	d.MipLevels = d.ArraySize = d.SampleDesc.Count = 1;
	d.Format = DXGI_FORMAT_NV12;
	d.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET | D3D11_BIND_UNORDERED_ACCESS;
	d.MiscFlags = D3D11_RESOURCE_MISC_SHARED | D3D11_RESOURCE_MISC_SHARED_NTHANDLE;
	for (int i = 0; i < PLACES; i++) {
		TRY("encoder picture", ID3D11Device_CreateTexture2D((ID3D11Device *)device11, &d, NULL, &r->texture[i]));
		TRY("share the encoder picture", share(q, r->texture[i], &r->surface[i]));
	}
	*out = r;
	return S_OK;
fail:
	cq_ring_drop(r);
	return hr;
}

void cq_ring_drop(cq_ring *r) {
	if (!r || InterlockedDecrement(&r->users) > 0) return;
	for (int i = 0; i < PLACES; i++) {
		DROP(r->texture[i]);
		DROP(r->surface[i]);
	}
	free(r);
}

void cq_ring_free(cq_ring *r, uint32_t place) {
	InterlockedExchange(&r->taken[place], 0);
	cq_ring_drop(r);
}

// finish sends the list and waits for it. The queue is apart from the game, so the wait is short.
static HRESULT finish(cq *q) {
	HRESULT hr = ID3D12GraphicsCommandList_Close(q->list);
	if (FAILED(hr)) return hr;
	ID3D12CommandList *lists[1] = { (ID3D12CommandList *)q->list };
	ID3D12CommandQueue_ExecuteCommandLists(q->queue, 1, lists);
	hr = ID3D12CommandQueue_Signal(q->queue, q->fence, ++q->done);
	if (FAILED(hr)) return hr;
	while (ID3D12Fence_GetCompletedValue(q->fence) < q->done) {
		hr = ID3D12Fence_SetEventOnCompletion(q->fence, q->done, q->event);
		if (FAILED(hr)) return hr;
		if (WaitForSingleObject(q->event, WAIT_MS) == WAIT_TIMEOUT && ID3D12Fence_GetCompletedValue(q->fence) < q->done) {
			hr = ID3D12Device_GetDeviceRemovedReason(q->device);
			if (FAILED(hr)) return hr;
		}
	}
	return ID3D12Device_GetDeviceRemovedReason(q->device);
}

static HRESULT begin(cq *q) {
	HRESULT hr = ID3D12CommandAllocator_Reset(q->memory);
	return FAILED(hr) ? hr : ID3D12GraphicsCommandList_Reset(q->list, q->memory, q->program);
}

static void change(cq *q, ID3D12Resource *what, D3D12_RESOURCE_STATES from, D3D12_RESOURCE_STATES to) {
	D3D12_RESOURCE_BARRIER b;
	memset(&b, 0, sizeof b);
	b.Type = D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
	b.Transition.pResource = what;
	b.Transition.Subresource = D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES;
	b.Transition.StateBefore = from;
	b.Transition.StateAfter = to;
	ID3D12GraphicsCommandList_ResourceBarrier(q->list, 1, &b);
}

int32_t cq_render(cq *q, cq_ring *r, float x, float y, float w, float h, int show, void **texture11, uint32_t *place, const char **where) {
	HRESULT hr;
	int to = -1;
	*texture11 = NULL;
	for (int i = 0; i < PLACES && to < 0; i++)
		if (InterlockedCompareExchange(&r->taken[i], 1, 0) == 0) to = i;
	if (to < 0) return S_OK;
	InterlockedIncrement(&r->users);

	AcquireSRWLockExclusive(&q->lock);
	int from = newest(q);
	q->reading = from;
	ID3D12Resource *picture = from >= 0 ? q->slots[from].out : NULL;
	ReleaseSRWLockExclusive(&q->lock);

	TRY("begin", begin(q));
	D3D12_CPU_DESCRIPTOR_HANDLE cpu;
	D3D12_GPU_DESCRIPTOR_HANDLE gpu;
	q->heap->lpVtbl->GetCPUDescriptorHandleForHeapStart(q->heap, &cpu);
	q->heap->lpVtbl->GetGPUDescriptorHandleForHeapStart(q->heap, &gpu);
	UINT step = ID3D12Device_GetDescriptorHandleIncrementSize(q->device, D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
	D3D12_SHADER_RESOURCE_VIEW_DESC sd;
	memset(&sd, 0, sizeof sd);
	sd.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
	if (picture) {
		D3D12_RESOURCE_DESC pd;
		picture->lpVtbl->GetDesc(picture, &pd);
		sd.Format = pd.Format;
	}
	sd.ViewDimension = D3D12_SRV_DIMENSION_TEXTURE2D;
	sd.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
	sd.Texture2D.MipLevels = 1;
	ID3D12Device_CreateShaderResourceView(q->device, picture, &sd, cpu);
	for (UINT plane = 0; plane < 2; plane++) {
		D3D12_UNORDERED_ACCESS_VIEW_DESC ud;
		memset(&ud, 0, sizeof ud);
		ud.Format = plane ? DXGI_FORMAT_R8G8_UNORM : DXGI_FORMAT_R8_UNORM;
		ud.ViewDimension = D3D12_UAV_DIMENSION_TEXTURE2D;
		ud.Texture2D.PlaneSlice = plane;
		cpu.ptr += step;
		ID3D12Device_CreateUnorderedAccessView(q->device, r->surface[to], NULL, &ud, cpu);
	}
	struct { float x, y, w, h; UINT width, height, show, pad; } c = { x, y, w, h, r->width, r->height, show && picture, 0 };
	ID3D12GraphicsCommandList_SetComputeRootSignature(q->list, q->root);
	ID3D12GraphicsCommandList_SetDescriptorHeaps(q->list, 1, &q->heap);
	ID3D12GraphicsCommandList_SetComputeRoot32BitConstants(q->list, 0, 8, &c, 0);
	ID3D12GraphicsCommandList_SetComputeRootDescriptorTable(q->list, 1, gpu);
	change(q, r->surface[to], D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
	// The captured picture only has to be read: Windows changes its state by itself.
	ID3D12GraphicsCommandList_Dispatch(q->list, (r->width / 2 + 7) / 8, (r->height / 2 + 7) / 8, 1);
	change(q, r->surface[to], D3D12_RESOURCE_STATE_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_COMMON);
	TRY("render", finish(q));
	*texture11 = r->texture[to];
	*place = to;
fail:
	AcquireSRWLockExclusive(&q->lock);
	q->reading = -1;
	ReleaseSRWLockExclusive(&q->lock);
	if (FAILED(hr)) cq_ring_free(r, to);
	return hr;
}

// --- GStreamer. Its D3D11 library is already loaded, and has no header for this compiler. ---

#define MAP_D3D11 (GST_MAP_FLAG_LAST << 1)

typedef struct { cq_ring *ring; uint32_t place; } picture;

static void picture_gone(gpointer p) {
	picture *o = p;
	cq_ring_free(o->ring, o->place);
	free(o);
}

static void *function(const char *name) {
	HMODULE m = GetModuleHandleW(L"gstd3d11-1.0-0.dll");
	return m ? (void *)GetProcAddress(m, name) : NULL;
}

int32_t cq_push(cq_ring *r, uint32_t place, void *texture11, void *gst_device, void *appsrc, uint64_t pts, uint64_t duration) {
	GstMemory *(*wrap)(void *, void *, void *, gsize, gpointer, GDestroyNotify) = function("gst_d3d11_allocator_alloc_wrapped");
	GstAllocator *allocator = gst_allocator_find("D3D11Memory");
	picture *o = malloc(sizeof *o);
	GstMemory *memory = NULL;
	if (allocator && wrap && o) {
		o->ring = r;
		o->place = place;
		memory = wrap(allocator, gst_device, texture11, (gsize)r->width * r->height * 3 / 2, o, picture_gone);
	}
	if (allocator) gst_object_unref(allocator);
	if (!memory) {
		free(o);
		cq_ring_free(r, place);
		return -1;
	}
	GstBuffer *b = gst_buffer_new();
	gst_buffer_append_memory(b, memory);
	GST_BUFFER_PTS(b) = pts;
	GST_BUFFER_DURATION(b) = duration;
	GstFlowReturn flow = gst_app_src_push_buffer(GST_APP_SRC(appsrc), b);
	return flow == GST_FLOW_OK || flow == GST_FLOW_FLUSHING || flow == GST_FLOW_EOS ? 0 : -1;
}

static GstPadProbeReturn picture_came(GstPad *pad, GstPadProbeInfo *info, gpointer p) {
	cq *q = p;
	gboolean (*is)(GstMemory *) = function("gst_is_d3d11_memory");
	guint (*index)(GstMemory *) = function("gst_d3d11_memory_get_subresource_index");
	GstMemory *m = gst_buffer_peek_memory(GST_PAD_PROBE_INFO_BUFFER(info), 0);
	GstCaps *caps = gst_pad_get_current_caps(pad);
	gint w = 0, h = 0;
	if (caps) {
		GstStructure *s = gst_caps_get_structure(caps, 0);
		gst_structure_get_int(s, "width", &w);
		gst_structure_get_int(s, "height", &h);
		gst_caps_unref(caps);
	}
	const char *where = "the picture is not in the card";
	HRESULT hr = E_NOTIMPL;
	GstMapInfo map;
	// Opened as a texture: if the picture is still in the ordinary memory, GStreamer sends it to the card here.
	if (m && is && index && is(m) && w > 0 && h > 0 && gst_memory_map(m, &map, GST_MAP_READ | MAP_D3D11)) {
		hr = keep_picture(q, (ID3D11Texture2D *)map.data, index(m), w, h, &where);
		gst_memory_unmap(m, &map);
	}
	if (FAILED(hr)) {
		AcquireSRWLockExclusive(&q->lock);
		q->broken = hr;
		q->step = where;
		ReleaseSRWLockExclusive(&q->lock);
	}
	return GST_PAD_PROBE_OK;
}

static void capture_gone(gpointer q) { cq_close(q); }

unsigned long cq_watch(cq *q, void *pad) {
	InterlockedIncrement(&q->users);
	return gst_pad_add_probe(GST_PAD(pad), GST_PAD_PROBE_TYPE_BUFFER, picture_came, q, capture_gone);
}

void cq_unwatch(void *pad, unsigned long id) { gst_pad_remove_probe(GST_PAD(pad), id); }

int32_t cq_broken(cq *q, const char **where) {
	AcquireSRWLockShared(&q->lock);
	int32_t hr = q->broken;
	*where = q->step;
	ReleaseSRWLockShared(&q->lock);
	return hr;
}

static double now_ms(void) {
	LARGE_INTEGER t, f;
	QueryPerformanceCounter(&t);
	QueryPerformanceFrequency(&f);
	return (double)t.QuadPart * 1000.0 / (double)f.QuadPart;
}

int32_t cq_waits(cq *q, void *gst_device, void *device11, double *draws, double *computes) {
	HRESULT hr;
	const char *unused, **where = &unused;
	void (*lock)(void *) = function("gst_d3d11_device_lock"), (*unlock)(void *) = function("gst_d3d11_device_unlock");
	ID3D11Device5 *five = NULL;
	ID3D11DeviceContext *plain = NULL;
	ID3D11DeviceContext4 *context = NULL;
	ID3D11Fence *fence = NULL;
	*draws = *computes = -1;
	double t = now_ms();
	TRY("", begin(q));
	TRY("", finish(q));
	*computes = now_ms() - t;
	TRY("", lock && unlock ? S_OK : E_NOTIMPL);
	TRY("", ID3D11Device_QueryInterface((ID3D11Device *)device11, &IID_ID3D11Device5, (void **)&five));
	TRY("", ID3D11Device5_CreateFence(five, 0, D3D11_FENCE_FLAG_NONE, &IID_ID3D11Fence, (void **)&fence));
	ID3D11Device_GetImmediateContext((ID3D11Device *)device11, &plain);
	TRY("", ID3D11DeviceContext_QueryInterface(plain, &IID_ID3D11DeviceContext4, (void **)&context));
	t = now_ms();
	lock(gst_device);
	hr = ID3D11DeviceContext4_Signal(context, fence, 1);
	ID3D11DeviceContext4_Flush(context);
	unlock(gst_device);
	while (SUCCEEDED(hr) && ID3D11Fence_GetCompletedValue(fence) < 1 && now_ms() - t < WAIT_MS) Sleep(1);
	if (SUCCEEDED(hr)) *draws = now_ms() - t;
fail:
	DROP(fence);
	DROP(context);
	DROP(plain);
	DROP(five);
	return hr;
}
