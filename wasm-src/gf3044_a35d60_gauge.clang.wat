	.file	"gf3044_a35d60_gauge.c"
	.functype	gf3044_gauge_state_size () -> (i32)
	.export_name	gf3044_gauge_state_size, gf3044GaugeStateSize
	.functype	gf3044_a35d60_gauge (i32) -> (i32)
	.export_name	gf3044_a35d60_gauge, gf3044A35D60Gauge
	.section	.text.gf3044_gauge_state_size,"R",@
	.hidden	gf3044_gauge_state_size         # -- Begin function gf3044_gauge_state_size
	.globl	gf3044_gauge_state_size
	.type	gf3044_gauge_state_size,@function
gf3044_gauge_state_size:                # @gf3044_gauge_state_size
	.functype	gf3044_gauge_state_size () -> (i32)
# %bb.0:
	i32.const	416
                                        # fallthrough-return
	end_function
                                        # -- End function
	.section	.text.gf3044_a35d60_gauge,"R",@
	.hidden	gf3044_a35d60_gauge             # -- Begin function gf3044_a35d60_gauge
	.globl	gf3044_a35d60_gauge
	.type	gf3044_a35d60_gauge,@function
gf3044_a35d60_gauge:                    # @gf3044_a35d60_gauge
	.functype	gf3044_a35d60_gauge (i32) -> (i32)
	.local  	i32, f32, f32, f32, f32, i32
# %bb.0:
	i32.const	1
	local.set	1
	local.get	0
	i32.const	1
	i32.store	412
	local.get	0
	i64.const	0
	i64.store	404:p2align=2
	local.get	0
	f32.load	252
	local.set	2
	local.get	0
	f32.load	20
	local.set	3
	local.get	0
	f32.load	16
	local.set	4
	block
	block
	local.get	0
	f32.load	372
	local.tee	5
	f32.const	0x0p0
	f32.ne
	br_if   	0                               # 0: down to label1
# %bb.1:
	local.get	0
	f32.load	376
	f32.const	0x0p0
	f32.eq
	br_if   	1                               # 1: down to label0
.LBB1_2:
	end_block                               # label1:
	local.get	4
	f32.const	0x0p0
	f32.ge
	i32.eqz
	br_if   	0                               # 0: down to label0
# %bb.3:
	local.get	2
	f32.const	0x0p0
	f32.eq
	br_if   	0                               # 0: down to label0
# %bb.4:
	local.get	0
	f32.load	380
	f32.const	0x0p0
	f32.ne
	br_if   	0                               # 0: down to label0
# %bb.5:
	i32.const	0
	local.set	1
	local.get	0
	i32.const	0
	i32.store	412
	block
	local.get	0
	f32.load	384
	f32.const	0x1p0
	f32.le
	i32.eqz
	br_if   	0                               # 0: down to label2
# %bb.6:
	local.get	0
	i32.const	4
	i32.store	408
	local.get	0
	i32.const	1065353216
	i32.store	392
	i32.const	0
	return
.LBB1_7:
	end_block                               # label2:
	local.get	0
	local.get	0
	f32.load	388
	local.get	0
	f32.load	292
	local.tee	2
	f32.add
	local.tee	4
	f32.store	388
	local.get	3
	local.get	3
	local.get	2
	f32.mul
	f32.mul
	local.tee	2
	local.get	2
	f32.add
	local.get	2
	local.get	5
	f32.const	0x0p0
	f32.ne
	f32.select
	local.set	2
	block
	block
	local.get	4
	f32.const	0x1.99999ap-3
	f32.lt
	i32.eqz
	br_if   	0                               # 0: down to label4
# %bb.8:
	local.get	2
	f32.const	0x1.8p1
	f32.mul
	local.set	4
	i32.const	1
	local.set	6
	br      	1                               # 1: down to label3
.LBB1_9:
	end_block                               # label4:
	block
	local.get	4
	f32.const	0x1p-1
	f32.lt
	i32.eqz
	br_if   	0                               # 0: down to label5
# %bb.10:
	local.get	2
	f32.const	0x1.8p0
	f32.mul
	local.set	4
	i32.const	2
	local.set	6
	br      	1                               # 1: down to label3
.LBB1_11:
	end_block                               # label5:
	local.get	2
	local.get	4
	local.get	4
	f32.add
	f32.div
	local.set	4
	i32.const	3
	local.set	6
.LBB1_12:
	end_block                               # label3:
	local.get	0
	local.get	4
	f32.store	404
	local.get	0
	local.get	6
	i32.store	408
	local.get	0
	local.get	4
	local.get	0
	f32.load	392
	f32.add
	f32.store	392
.LBB1_13:
	end_block                               # label0:
	local.get	1
                                        # fallthrough-return
	end_function
                                        # -- End function
	.type	gf3044_gauge_scratch,@object    # @gf3044_gauge_scratch
	.section	.bss.gf3044_gauge_scratch,"R",@
	.p2align	4, 0x0
gf3044_gauge_scratch:
	.skip	4096
	.size	gf3044_gauge_scratch, 4096

	.no_dead_strip	gf3044_a35d60_gauge
	.no_dead_strip	gf3044_gauge_scratch
	.no_dead_strip	gf3044_gauge_state_size
	.ident	"Apple clang version 21.0.0 (clang-2100.4.1.1)"
	.no_dead_strip	__indirect_function_table
	.section	.custom_section.producers,"",@
	.int8	1
	.int8	12
	.ascii	"processed-by"
	.int8	1
	.int8	11
	.ascii	"Apple clang"
	.int8	25
	.ascii	"21.0.0 (clang-2100.4.1.1)"
	.section	.bss.gf3044_gauge_scratch,"R",@
	.section	.custom_section.target_features,"",@
	.int8	8
	.int8	43
	.int8	11
	.ascii	"bulk-memory"
	.int8	43
	.int8	15
	.ascii	"bulk-memory-opt"
	.int8	43
	.int8	22
	.ascii	"call-indirect-overlong"
	.int8	43
	.int8	10
	.ascii	"multivalue"
	.int8	43
	.int8	15
	.ascii	"mutable-globals"
	.int8	43
	.int8	19
	.ascii	"nontrapping-fptoint"
	.int8	43
	.int8	15
	.ascii	"reference-types"
	.int8	43
	.int8	8
	.ascii	"sign-ext"
	.section	.bss.gf3044_gauge_scratch,"R",@
