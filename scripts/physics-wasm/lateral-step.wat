(module
  (func $axleAcceleration (param $slip f64) (param $limit f64) (result f64)
    (f64.div
      (f64.mul (local.get $slip) (local.get $limit))
      (f64.add (f64.const 1) (f64.abs (local.get $slip)))))

  (func (export "stepLateral")
    (param $forward f64) (param $lateral f64) (param $yawRate f64)
    (param $steering f64) (param $grip f64) (param $seconds f64)
    (result f64 f64)
    (local $scale f64) (local $front f64) (local $rear f64)
    (local.set $scale
      (f64.div (f64.const 4) (f64.max (f64.const 2) (f64.abs (local.get $forward)))))
    (local.set $front
      (call $axleAcceleration
        (f64.mul (local.get $scale)
          (f64.sub
            (f64.mul (local.get $forward) (local.get $steering))
            (f64.add (local.get $lateral) (f64.mul (f64.const 0.9) (local.get $yawRate)))))
        (f64.mul (f64.const 6) (local.get $grip))))
    (local.set $rear
      (call $axleAcceleration
        (f64.mul (local.get $scale)
          (f64.sub (f64.mul (f64.const 1.1) (local.get $yawRate)) (local.get $lateral)))
        (f64.mul (f64.const 6) (local.get $grip))))
    (f64.add (local.get $lateral)
      (f64.mul (local.get $seconds)
        (f64.sub (f64.add (local.get $front) (local.get $rear))
          (f64.mul (local.get $forward) (local.get $yawRate)))))
    (f64.add (local.get $yawRate)
      (f64.mul (local.get $seconds)
        (f64.div
          (f64.sub (f64.mul (f64.const 0.9) (local.get $front)) (f64.mul (f64.const 1.1) (local.get $rear)))
          (f64.const 1.6))))))
