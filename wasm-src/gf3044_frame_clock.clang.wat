	.file	"gf3044_frame_clock.c"
	.functype	gf3044FrameClockStateSize () -> (i32)
	.export_name	gf3044FrameClockStateSize, gf3044FrameClockStateSize
	.functype	gf3044FrameClockReset (i32) -> ()
	.export_name	gf3044FrameClockReset, gf3044FrameClockReset
	.functype	gf3044FrameClockPush (i32, f64) -> (f64)
	.export_name	gf3044FrameClockPush, gf3044FrameClockPush
	.functype	gf3044FrameClockTake (i32, f64) -> (f64)
	.export_name	gf3044FrameClockTake, gf3044FrameClockTake
	.functype	gf3044FrameClockPending (i32) -> (f64)
	.export_name	gf3044FrameClockPending, gf3044FrameClockPending
	.section	.text.gf3044FrameClockStateSize,"R",@
	.hidden	gf3044FrameClockStateSize       # -- Begin function gf3044FrameClockStateSize
	.globl	gf3044FrameClockStateSize
	.type	gf3044FrameClockStateSize,@function
gf3044FrameClockStateSize:              # @gf3044FrameClockStateSize
	.functype	gf3044FrameClockStateSize () -> (i32)
# %bb.0:
	i32.const	8
                                        # fallthrough-return
	end_function
                                        # -- End function
	.section	.text.gf3044FrameClockReset,"R",@
	.hidden	gf3044FrameClockReset           # -- Begin function gf3044FrameClockReset
	.globl	gf3044FrameClockReset
	.type	gf3044FrameClockReset,@function
gf3044FrameClockReset:                  # @gf3044FrameClockReset
	.functype	gf3044FrameClockReset (i32) -> ()
# %bb.0:
	block   	
	local.get	0
	i32.eqz
	br_if   	0                               # 0: down to label0
# %bb.1:
	local.get	0
	i64.const	0
	i64.store	0
.LBB1_2:
	end_block                               # label0:
                                        # fallthrough-return
	end_function
                                        # -- End function
	.section	.text.gf3044FrameClockPush,"R",@
	.hidden	gf3044FrameClockPush            # -- Begin function gf3044FrameClockPush
	.globl	gf3044FrameClockPush
	.type	gf3044FrameClockPush,@function
gf3044FrameClockPush:                   # @gf3044FrameClockPush
	.functype	gf3044FrameClockPush (i32, f64) -> (f64)
# %bb.0:
	block   	
	local.get	0
	br_if   	0                               # 0: down to label1
# %bb.1:
	f64.const	0x0p0
	return
.LBB2_2:
	end_block                               # label1:
	local.get	0
	f64.const	0x1.f4p8
	local.get	1
	f64.const	0x0p0
	local.get	1
	f64.const	0x0p0
	f64.gt  
	f64.select
	local.get	0
	f64.load	0
	f64.add 
	local.tee	1
	local.get	1
	f64.const	0x1.f4p8
	f64.gt  
	f64.select
	local.tee	1
	f64.store	0
	local.get	1
                                        # fallthrough-return
	end_function
                                        # -- End function
	.section	.text.gf3044FrameClockTake,"R",@
	.hidden	gf3044FrameClockTake            # -- Begin function gf3044FrameClockTake
	.globl	gf3044FrameClockTake
	.type	gf3044FrameClockTake,@function
gf3044FrameClockTake:                   # @gf3044FrameClockTake
	.functype	gf3044FrameClockTake (i32, f64) -> (f64)
	.local  	f64, f64, f64
# %bb.0:
	f64.const	0x0p0
	local.set	2
	block   	
	local.get	0
	i32.eqz
	br_if   	0                               # 0: down to label2
# %bb.1:
	f64.const	0x0p0
	local.set	3
	local.get	1
	f64.const	0x0p0
	f64.gt  
	i32.eqz
	br_if   	0                               # 0: down to label2
# %bb.2:
	f64.const	0x0p0
	local.set	2
	block   	
	local.get	0
	f64.load	0
	local.tee	4
	f64.const	0x1.12e0be826d695p-30
	f64.gt  
	i32.eqz
	br_if   	0                               # 0: down to label3
# %bb.3:
	f64.const	0x0p0
	local.get	4
	local.get	1
	f64.const	0x1p1
	local.get	4
	local.get	4
	f64.const	0x1p1
	f64.gt  
	f64.select
	local.tee	2
	local.get	1
	local.get	2
	f64.lt  
	f64.select
	local.tee	2
	f64.sub 
	local.tee	1
	local.get	1
	f64.const	0x1.12e0be826d695p-30
	f64.lt  
	f64.select
	local.set	3
.LBB3_4:
	end_block                               # label3:
	local.get	0
	local.get	3
	f64.store	0
.LBB3_5:
	end_block                               # label2:
	local.get	2
                                        # fallthrough-return
	end_function
                                        # -- End function
	.section	.text.gf3044FrameClockPending,"R",@
	.hidden	gf3044FrameClockPending         # -- Begin function gf3044FrameClockPending
	.globl	gf3044FrameClockPending
	.type	gf3044FrameClockPending,@function
gf3044FrameClockPending:                # @gf3044FrameClockPending
	.functype	gf3044FrameClockPending (i32) -> (f64)
# %bb.0:
	block   	
	local.get	0
	br_if   	0                               # 0: down to label4
# %bb.1:
	f64.const	0x0p0
	return
.LBB4_2:
	end_block                               # label4:
	local.get	0
	f64.load	0
                                        # fallthrough-return
	end_function
                                        # -- End function
	.no_dead_strip	gf3044FrameClockPending
	.no_dead_strip	gf3044FrameClockPush
	.no_dead_strip	gf3044FrameClockReset
	.no_dead_strip	gf3044FrameClockStateSize
	.no_dead_strip	gf3044FrameClockTake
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
	.section	.text.gf3044FrameClockPending,"R",@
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
	.section	.text.gf3044FrameClockPending,"R",@
