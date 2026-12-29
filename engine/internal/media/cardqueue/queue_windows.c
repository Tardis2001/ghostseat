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
#include <dxgi1_5.h>
#include <gst/app/gstappsrc.h>
#include <gst/gst.h>
#include <stdlib.h>
#include <string.h>

#include "queue_windows.h"

#define SLOTS 4
#define PLACES 6
#define WAIT_MS 1000
#define POINTER_MAX 512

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
	// The pointer of the mouse, drawn with the picture: what covers and what inverts, one after the other, in 32 bits per
	// point. Only cq_render sends it to the card, while nobody there is reading.
	uint32_t *pointer;
	UINT pointer_w, pointer_h, pointer_version, pointer_sent;
	int pointer_x, pointer_y, pointer_shown, turned;
	ID3D12Resource *pointer_out;
	void *pointer_map;
	HANDLE fresh; // Something new to draw.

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
	// The same textures for GStreamer. They live as long as the ring: the encoder of NVIDIA registers each one it sees for the
	// first time.
	GstMemory *memory[PLACES];
	UINT width, height;
};

static const char shader[] =
	"cbuffer C : register(b0) { float4 rect; uint2 size; uint show; uint turned; float2 desk; int2 at0; uint2 pointer; uint pointed; uint pad; };\n"
	"Texture2D<float4> src : register(t0);\n"
	"ByteAddressBuffer shape : register(t1);\n"
	"SamplerState linearClamp : register(s0);\n"
	"RWTexture2D<unorm float> luma : register(u0);\n"
	"RWTexture2D<unorm float2> chroma : register(u1);\n"
	"float4 unpack(uint v) { return float4((v >> 16) & 255, (v >> 8) & 255, v & 255, v >> 24) / 255.0; }\n"
	"float3 at(float2 p) {\n"
	"  float2 t = (p - rect.xy) / rect.zw;\n"
	"  if (show == 0 || any(t < 0) || any(t > 1)) return float3(0, 0, 0);\n"
	// The picture of a monitor that is turned comes as the panel sees it.
	"  float2 s = turned == 1 ? float2(t.y, 1 - t.x) : turned == 2 ? 1 - t : turned == 3 ? float2(1 - t.y, t.x) : t;\n"
	"  float3 c = saturate(src.SampleLevel(linearClamp, s, 0).rgb);\n"
	"  int2 q = int2(floor(t * desk)) - at0;\n"
	"  if (pointed && all(q >= 0) && all(q < int2(pointer))) {\n"
	"    uint i = q.y * pointer.x + q.x;\n"
	"    float4 over = unpack(shape.Load(i * 4));\n"
	"    float3 invert = unpack(shape.Load((pointer.x * pointer.y + i) * 4)).rgb;\n"
	"    c = abs(lerp(c, over.rgb, over.a) - invert);\n"
	"  }\n"
	"  return c;\n"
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
	D3D12_ROOT_PARAMETER params[3];
	memset(params, 0, sizeof params);
	params[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
	params[0].Constants.Num32BitValues = 16;
	params[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
	params[1].DescriptorTable.NumDescriptorRanges = 2;
	params[1].DescriptorTable.pDescriptorRanges = ranges;
	params[2].ParameterType = D3D12_ROOT_PARAMETER_TYPE_SRV;
	params[2].Descriptor.ShaderRegister = 1;
	D3D12_STATIC_SAMPLER_DESC sampler;
	memset(&sampler, 0, sizeof sampler);
	sampler.Filter = D3D12_FILTER_MIN_MAG_LINEAR_MIP_POINT;
	sampler.AddressU = sampler.AddressV = sampler.AddressW = D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
	sampler.ComparisonFunc = D3D12_COMPARISON_FUNC_NEVER;
	sampler.MaxLOD = D3D12_FLOAT32_MAX;
	D3D12_ROOT_SIGNATURE_DESC rd = { 3, params, 1, &sampler, D3D12_ROOT_SIGNATURE_FLAG_NONE };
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
	q->fresh = CreateEventW(NULL, FALSE, FALSE, NULL);
	q->pointer = calloc(2 * POINTER_MAX * POINTER_MAX, sizeof *q->pointer);
	TRY("event", q->event && q->fresh && q->pointer ? S_OK : E_OUTOFMEMORY);
	D3D12_HEAP_PROPERTIES near_heap = { D3D12_HEAP_TYPE_UPLOAD, D3D12_CPU_PAGE_PROPERTY_UNKNOWN, D3D12_MEMORY_POOL_UNKNOWN, 0, 0 };
	D3D12_RESOURCE_DESC bd;
	memset(&bd, 0, sizeof bd);
	bd.Dimension = D3D12_RESOURCE_DIMENSION_BUFFER;
	bd.Width = 2 * POINTER_MAX * POINTER_MAX * sizeof *q->pointer;
	bd.Height = bd.DepthOrArraySize = bd.MipLevels = bd.SampleDesc.Count = 1;
	bd.Layout = D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
	TRY("pointer", ID3D12Device_CreateCommittedResource(q->device, &near_heap, D3D12_HEAP_FLAG_NONE, &bd, D3D12_RESOURCE_STATE_GENERIC_READ, NULL, &IID_ID3D12Resource, (void **)&q->pointer_out));
	TRY("pointer", ID3D12Resource_Map(q->pointer_out, 0, NULL, &q->pointer_map));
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
	DROP(q->pointer_out);
	DROP(q->list);
	DROP(q->memory);
	DROP(q->program);
	DROP(q->root);
	DROP(q->heap);
	DROP(q->fence);
	DROP(q->queue);
	DROP(q->device);
	if (q->event) CloseHandle(q->event);
	if (q->fresh) CloseHandle(q->fresh);
	free(q->pointer);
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

// keep_picture copies a captured picture to a free place, and waits for the copy: when it returns, the picture is ready for
// the other queue. It runs in the thread of the capture, which has nothing else to do meanwhile.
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
		// Someone is reading the old ones: it takes a moment.
		for (int i = 0; i < WAIT_MS && q->reading >= 0; i++) {
			ReleaseSRWLockExclusive(&q->lock);
			Sleep(1);
			AcquireSRWLockExclusive(&q->lock);
		}
		if (q->reading >= 0) goto out;
		hr = make_slots(q, device, w, h, d.Format, where);
		if (FAILED(hr)) goto out;
	}
	int keep = newest(q), to = -1;
	UINT64 done = ID3D11Fence_GetCompletedValue(q->copied);
	for (int i = 0; i < SLOTS && to < 0; i++)
		if (i != keep && i != q->reading && q->slots[i].value <= done) to = i;
	if (to < 0) goto out; // Copies that never ended: the card is stuck, and the next picture tries again.
	D3D11_BOX box = { 0, 0, 0, w, h, 1 };
	ID3D11DeviceContext4_CopySubresourceRegion(q->context, (ID3D11Resource *)q->slots[to].in, 0, 0, 0, 0, (ID3D11Resource *)texture, sub, &box);
	UINT64 mine = ++q->copies;
	hr = ID3D11DeviceContext4_Signal(q->context, q->copied, mine);
	if (FAILED(hr)) {
		*where = "signal";
		goto out;
	}
	q->slots[to].value = mine;
	ID3D11DeviceContext4_Flush(q->context);
	ID3D11Fence *copied = q->copied;
	ID3D11Fence_AddRef(copied);
	ReleaseSRWLockExclusive(&q->lock);
	HANDLE ready = CreateEventW(NULL, FALSE, FALSE, NULL);
	if (ready && ID3D11Fence_GetCompletedValue(copied) < mine && SUCCEEDED(ID3D11Fence_SetEventOnCompletion(copied, mine, ready))) WaitForSingleObject(ready, WAIT_MS);
	if (ready) CloseHandle(ready);
	ID3D11Fence_Release(copied);
	SetEvent(q->fresh);
	ID3D11Device_Release(device);
	return ID3D11Device_GetDeviceRemovedReason(q->source);
out:
	ReleaseSRWLockExclusive(&q->lock);
	ID3D11Device_Release(device);
	return hr;
}

int cq_wait(cq *q, uint32_t ms) { return WaitForSingleObject(q->fresh, ms) == WAIT_OBJECT_0; }

void cq_wake(cq *q) { SetEvent(q->fresh); }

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
		if (r->memory[i]) gst_memory_unref(r->memory[i]);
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
	int on_side = q->turned == 1 || q->turned == 3;
	struct {
		float x, y, w, h;
		UINT width, height, show, turned;
		float desk_w, desk_h;
		int px, py;
		UINT pw, ph, pointed, pad;
	} c = { x, y, w, h, r->width, r->height, show && picture, q->turned, on_side ? q->height : q->width, on_side ? q->width : q->height,
		q->pointer_x, q->pointer_y, q->pointer_w, q->pointer_h, q->pointer_shown && q->pointer_w > 0, 0 };
	if (q->pointer_sent != q->pointer_version) {
		// Nothing of ours is in the card now: the list before this one was waited for.
		memcpy(q->pointer_map, q->pointer, 2 * (size_t)q->pointer_w * q->pointer_h * sizeof *q->pointer);
		q->pointer_sent = q->pointer_version;
	}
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
	ID3D12GraphicsCommandList_SetComputeRootSignature(q->list, q->root);
	ID3D12GraphicsCommandList_SetDescriptorHeaps(q->list, 1, &q->heap);
	ID3D12GraphicsCommandList_SetComputeRoot32BitConstants(q->list, 0, 16, &c, 0);
	ID3D12GraphicsCommandList_SetComputeRootDescriptorTable(q->list, 1, gpu);
	ID3D12GraphicsCommandList_SetComputeRootShaderResourceView(q->list, 2, ID3D12Resource_GetGPUVirtualAddress(q->pointer_out));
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

// --- the monitor, through the desktop duplication of Windows ---

struct cq_screen {
	cq *q;
	HMONITOR monitor;
	ID3D11Device *device;
	IDXGIOutput *output;
	IDXGIOutputDuplication *copy;
	int holding, first;
	UINT8 *shape;
	UINT shape_size;
};

static HRESULT duplicate(cq_screen *s) {
	IDXGIOutput5 *five = NULL;
	IDXGIOutput1 *one = NULL;
	HRESULT hr;
	if (s->copy) {
		if (s->holding) IDXGIOutputDuplication_ReleaseFrame(s->copy);
		s->holding = 0;
		DROP(s->copy);
	}
	// Asking for these colours, Windows itself turns HDR into them.
	const DXGI_FORMAT formats[1] = { DXGI_FORMAT_B8G8R8A8_UNORM };
	if (SUCCEEDED(IDXGIOutput_QueryInterface(s->output, &IID_IDXGIOutput5, (void **)&five))) hr = IDXGIOutput5_DuplicateOutput1(five, (IUnknown *)s->device, 0, 1, formats, &s->copy);
	else if (SUCCEEDED(hr = IDXGIOutput_QueryInterface(s->output, &IID_IDXGIOutput1, (void **)&one))) hr = IDXGIOutput1_DuplicateOutput(one, (IUnknown *)s->device, &s->copy);
	DROP(five);
	DROP(one);
	if (FAILED(hr)) return hr;
	s->first = 1;
	DXGI_OUTDUPL_DESC d;
	IDXGIOutputDuplication_GetDesc(s->copy, &d);
	AcquireSRWLockExclusive(&s->q->lock);
	s->q->turned = d.Rotation == DXGI_MODE_ROTATION_ROTATE90 ? 1 : d.Rotation == DXGI_MODE_ROTATION_ROTATE180 ? 2 : d.Rotation == DXGI_MODE_ROTATION_ROTATE270 ? 3 : 0;
	ReleaseSRWLockExclusive(&s->q->lock);
	return S_OK;
}

int32_t cq_screen_open(cq *q, void *monitor, cq_screen **out, const char **where) {
	HRESULT hr;
	IDXGIFactory1 *factory = NULL;
	IDXGIAdapter1 *card = NULL;
	IDXGIDevice1 *dxgi = NULL;
	LUID home;
	cq_screen *s = calloc(1, sizeof *s);
	if (!s) return E_OUTOFMEMORY;
	InterlockedIncrement(&q->users);
	s->q = q;
	s->monitor = monitor;
	HMODULE dll = LoadLibraryExW(L"dxgi.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32), d3d11 = LoadLibraryExW(L"d3d11.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
	HRESULT (WINAPI *make_factory)(REFIID, void **) = dll ? (void *)GetProcAddress(dll, "CreateDXGIFactory1") : NULL;
	PFN_D3D11_CREATE_DEVICE make_device = d3d11 ? (PFN_D3D11_CREATE_DEVICE)(void *)GetProcAddress(d3d11, "D3D11CreateDevice") : NULL;
	TRY("dxgi.dll", make_factory && make_device ? S_OK : E_NOTIMPL);
	TRY("dxgi", make_factory(&IID_IDXGIFactory1, (void **)&factory));
	q->device->lpVtbl->GetAdapterLuid(q->device, &home);
	hr = DXGI_ERROR_NOT_FOUND;
	for (UINT i = 0; !s->output && IDXGIFactory1_EnumAdapters1(factory, i, &card) == S_OK; i++) {
		DXGI_ADAPTER_DESC1 d;
		IDXGIOutput *o = NULL;
		IDXGIAdapter1_GetDesc1(card, &d);
		for (UINT n = 0; !s->output && IDXGIAdapter1_EnumOutputs(card, n, &o) == S_OK; n++) {
			DXGI_OUTPUT_DESC od;
			if (SUCCEEDED(IDXGIOutput_GetDesc(o, &od)) && od.Monitor == s->monitor) {
				// A laptop may have the monitor in one card and the encoder in another.
				hr = memcmp(&d.AdapterLuid, &home, sizeof home) ? DXGI_ERROR_UNSUPPORTED : S_OK;
				s->output = o;
			} else IDXGIOutput_Release(o);
			o = NULL;
		}
		if (!s->output) DROP(card);
	}
	TRY("monitor", hr);
	TRY("capture device", make_device((IDXGIAdapter *)card, D3D_DRIVER_TYPE_UNKNOWN, NULL, D3D11_CREATE_DEVICE_BGRA_SUPPORT, NULL, 0, D3D11_SDK_VERSION, &s->device, NULL, NULL));
	// One small copy per picture, ahead of the game.
	if (SUCCEEDED(ID3D11Device_QueryInterface(s->device, &IID_IDXGIDevice1, (void **)&dxgi))) {
		IDXGIDevice1_SetGPUThreadPriority(dxgi, 7);
		IDXGIDevice1_SetMaximumFrameLatency(dxgi, 1);
	}
	TRY("duplication", duplicate(s));
	*out = s;
	s = NULL;
fail:
	DROP(dxgi);
	DROP(card);
	DROP(factory);
	cq_screen_close(s);
	return hr;
}

void cq_screen_close(cq_screen *s) {
	if (!s) return;
	if (s->copy && s->holding) IDXGIOutputDuplication_ReleaseFrame(s->copy);
	DROP(s->copy);
	DROP(s->output);
	DROP(s->device);
	free(s->shape);
	cq_close(s->q);
	free(s);
}

// set_pointer turns a shape of Windows into the two parts the shader uses.
static void set_pointer(cq *q, const UINT8 *from, const DXGI_OUTDUPL_POINTER_SHAPE_INFO *info) {
	UINT w = info->Width, h = info->Type == DXGI_OUTDUPL_POINTER_SHAPE_TYPE_MONOCHROME ? info->Height / 2 : info->Height;
	if (w > POINTER_MAX || h > POINTER_MAX) w = h = 0;
	AcquireSRWLockExclusive(&q->lock);
	uint32_t *over = q->pointer, *invert = q->pointer + (size_t)w * h;
	for (UINT y = 0; y < h; y++) {
		const UINT8 *row = from + (size_t)y * info->Pitch;
		for (UINT x = 0; x < w; x++, over++, invert++) {
			*over = *invert = 0;
			if (info->Type == DXGI_OUTDUPL_POINTER_SHAPE_TYPE_MONOCHROME) {
				UINT8 bit = 0x80 >> (x & 7);
				int keep = row[x / 8] & bit, flip = row[(size_t)h * info->Pitch + x / 8] & bit;
				if (!keep) *over = flip ? 0xffffffff : 0xff000000;
				else if (flip) *invert = 0x00ffffff;
				continue;
			}
			uint32_t v;
			memcpy(&v, row + x * 4, sizeof v);
			if (info->Type == DXGI_OUTDUPL_POINTER_SHAPE_TYPE_COLOR) *over = v;
			else if (v >> 24) *invert = v & 0x00ffffff;
			else *over = v | 0xff000000;
		}
	}
	q->pointer_w = w;
	q->pointer_h = h;
	q->pointer_version++;
	ReleaseSRWLockExclusive(&q->lock);
}

int32_t cq_screen_next(cq_screen *s, uint32_t ms, cq_news *news, const char **where) {
	DXGI_OUTDUPL_FRAME_INFO f;
	IDXGIResource *resource = NULL;
	ID3D11Texture2D *texture = NULL;
	memset(news, 0, sizeof *news);
	*where = "duplication";
	HRESULT hr;
	if (!s->copy) {
		// A game in full screen, a change of size or the question of the administrator took it away.
		hr = duplicate(s);
		if (FAILED(hr)) {
			Sleep(100);
			news->lost = 1;
			return hr == E_ACCESSDENIED || hr == DXGI_ERROR_ACCESS_LOST || hr == DXGI_ERROR_SESSION_DISCONNECTED || hr == DXGI_ERROR_NOT_CURRENTLY_AVAILABLE || hr == DXGI_ERROR_MODE_CHANGE_IN_PROGRESS || hr == E_INVALIDARG ? S_OK : hr;
		}
	}
	// Windows gathers the changes until the picture is let go of: right before the next one is the best moment.
	if (s->holding) {
		IDXGIOutputDuplication_ReleaseFrame(s->copy);
		s->holding = 0;
	}
	hr = IDXGIOutputDuplication_AcquireNextFrame(s->copy, ms, &f, &resource);
	if (hr == DXGI_ERROR_WAIT_TIMEOUT) return S_OK;
	if (hr == DXGI_ERROR_ACCESS_LOST || hr == DXGI_ERROR_INVALID_CALL) {
		DROP(s->copy);
		news->lost = 1;
		return S_OK;
	}
	if (FAILED(hr)) return hr;
	s->holding = 1;

	if (f.PointerShapeBufferSize > 0) {
		DXGI_OUTDUPL_POINTER_SHAPE_INFO info;
		UINT need = f.PointerShapeBufferSize;
		if (need > s->shape_size) {
			free(s->shape);
			s->shape = malloc(need);
			s->shape_size = s->shape ? need : 0;
		}
		if (s->shape && SUCCEEDED(IDXGIOutputDuplication_GetFramePointerShape(s->copy, s->shape_size, s->shape, &need, &info))) set_pointer(s->q, s->shape, &info);
	}
	if (f.LastMouseUpdateTime.QuadPart) {
		AcquireSRWLockExclusive(&s->q->lock);
		int shown = f.PointerPosition.Visible;
		news->pointer = shown || s->q->pointer_shown;
		s->q->pointer_shown = shown;
		if (shown) {
			s->q->pointer_x = f.PointerPosition.Position.x;
			s->q->pointer_y = f.PointerPosition.Position.y;
		}
		ReleaseSRWLockExclusive(&s->q->lock);
	}
	// The first one is the whole screen, also when nothing changed since.
	if (f.LastPresentTime.QuadPart || s->first) {
		s->first = 0;
		D3D11_TEXTURE2D_DESC d;
		hr = IDXGIResource_QueryInterface(resource, &IID_ID3D11Texture2D, (void **)&texture);
		if (SUCCEEDED(hr)) {
			ID3D11Texture2D_GetDesc(texture, &d);
			hr = keep_picture(s->q, texture, 0, d.Width, d.Height, where);
			news->pictures = f.AccumulatedFrames ? f.AccumulatedFrames : 1;
			news->width = s->q->turned & 1 ? d.Height : d.Width;
			news->height = s->q->turned & 1 ? d.Width : d.Height;
		}
	} else if (news->pointer) SetEvent(s->q->fresh);
	DROP(texture);
	DROP(resource);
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
	if (!r->memory[place] && wrap) {
		GstAllocator *allocator = gst_allocator_find("D3D11Memory");
		if (allocator) {
			r->memory[place] = wrap(allocator, gst_device, texture11, (gsize)r->width * r->height * 3 / 2, NULL, NULL);
			gst_object_unref(allocator);
		}
	}
	picture *o = malloc(sizeof *o);
	if (!r->memory[place] || !o) {
		free(o);
		cq_ring_free(r, place);
		return -1;
	}
	// The picture in it is new: without this, whoever reads it back gets the first one for ever.
	GstMapInfo map;
	if (gst_memory_map(r->memory[place], &map, GST_MAP_WRITE | MAP_D3D11)) gst_memory_unmap(r->memory[place], &map);
	o->ring = r;
	o->place = place;
	GstBuffer *b = gst_buffer_new();
	gst_buffer_append_memory(b, gst_memory_ref(r->memory[place]));
	// The place is free when the encoder lets go of the buffer.
	gst_mini_object_set_qdata(GST_MINI_OBJECT(b), g_quark_from_static_string("ghostseat-place"), o, picture_gone);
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

int32_t cq_check(cq *q, cq_ring *r, void *gst_device, void *device11, const char **where) {
	HRESULT hr;
	void (*lock)(void *) = function("gst_d3d11_device_lock"), (*unlock)(void *) = function("gst_d3d11_device_unlock");
	ID3D11Device *device = device11;
	ID3D11DeviceContext *context = NULL;
	ID3D11Texture2D *copy = NULL;
	void *black = NULL;
	uint32_t place = 0;
	TRY("check", lock && unlock ? S_OK : E_NOTIMPL);
	hr = cq_render(q, r, 0, 0, r->width, r->height, 0, &black, &place, where);
	if (FAILED(hr)) goto fail;
	TRY("check", black ? S_OK : E_UNEXPECTED);
	D3D11_TEXTURE2D_DESC d;
	ID3D11Texture2D_GetDesc((ID3D11Texture2D *)black, &d);
	d.Usage = D3D11_USAGE_STAGING;
	d.BindFlags = d.MiscFlags = 0;
	d.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
	TRY("check", ID3D11Device_CreateTexture2D(device, &d, NULL, &copy));
	ID3D11Device_GetImmediateContext(device, &context);
	D3D11_MAPPED_SUBRESOURCE m;
	lock(gst_device);
	ID3D11DeviceContext_CopyResource(context, (ID3D11Resource *)copy, (ID3D11Resource *)black);
	hr = ID3D11DeviceContext_Map(context, (ID3D11Resource *)copy, 0, D3D11_MAP_READ, 0, &m);
	if (SUCCEEDED(hr)) {
		// Black in the colours of video is 16 and 128, 128. A card that did not write, or wrote elsewhere, leaves something else.
		const UINT8 *luma = m.pData, *chroma = luma + (size_t)m.RowPitch * r->height;
		for (UINT i = 0; i < 16 && hr == S_OK; i++) {
			UINT x = (r->width - 1) * i / 15, y = (r->height - 1) * ((i * 7) % 16) / 15;
			UINT8 l = luma[(size_t)y * m.RowPitch + x], u = chroma[(size_t)(y / 2) * m.RowPitch + (x & ~1u)], v = chroma[(size_t)(y / 2) * m.RowPitch + (x | 1u)];
			if (l < 15 || l > 17 || u < 127 || u > 129 || v < 127 || v > 129) hr = E_FAIL;
		}
		ID3D11DeviceContext_Unmap(context, (ID3D11Resource *)copy, 0);
	}
	unlock(gst_device);
	if (FAILED(hr)) *where = "the picture does not reach the encoder";
fail:
	if (black) cq_ring_free(r, place);
	DROP(copy);
	DROP(context);
	return hr;
}

int32_t cq_break(cq *q) {
	ID3D12Device5 *five = NULL;
	HRESULT hr = ID3D12Device_QueryInterface(q->device, &IID_ID3D12Device5, (void **)&five);
	if (SUCCEEDED(hr)) ID3D12Device5_RemoveDevice(five);
	DROP(five);
	SetEvent(q->fresh);
	return hr;
}

void cq_pretend(cq *q, int type, uint32_t w, uint32_t h, uint32_t pitch, const void *shape, int x, int y, int turned) {
	DXGI_OUTDUPL_POINTER_SHAPE_INFO info;
	memset(&info, 0, sizeof info);
	info.Type = type;
	info.Width = w;
	info.Height = h;
	info.Pitch = pitch;
	set_pointer(q, shape, &info);
	AcquireSRWLockExclusive(&q->lock);
	q->pointer_x = x;
	q->pointer_y = y;
	q->pointer_shown = 1;
	q->turned = turned;
	ReleaseSRWLockExclusive(&q->lock);
	SetEvent(q->fresh);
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
