Pod::Spec.new do |s|
  s.name           = 'CocoPlaceSearch'
  s.version        = '0.1.0'
  s.summary        = 'Apple Maps place search for the COCO location picker'
  s.author         = 'COCO'
  s.homepage       = 'https://cococlimbing.com'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'MapKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '*.swift'
end
