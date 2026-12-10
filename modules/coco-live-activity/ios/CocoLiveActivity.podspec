Pod::Spec.new do |s|
  s.name           = 'CocoLiveActivity'
  s.version        = '0.1.0'
  s.summary        = 'Starts, updates and ends the COCO session Live Activity'
  s.author         = 'COCO'
  s.homepage       = 'https://cococlimbing.com'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.weak_frameworks = 'ActivityKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '*.swift'
end
